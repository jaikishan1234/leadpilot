import "server-only";

import { and, desc, eq, isNull, sql } from "drizzle-orm";

import { activeJobConflictMessage, isActiveJobConstraintError } from "../../../lib/jobs/conflict.ts";
import { acquireCampaignLockAndAssertNoActiveJob } from "./advisory-lock.ts";
import { AppError } from "../../../server/errors.ts";

import { getDb } from "../client.ts";
import {
  jobs,
  processingEvents,
  type Job,
} from "../schema.ts";

type TxLike = {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  execute: (query: any) => Promise<{ rows: unknown[] }>;
};

export interface CreateJobInput {
  campaignId: string;
  stage: (typeof jobs.$inferInsert)["stage"];
}

export interface VerifyJobInput {
  jobId: string;
  campaignId: string;
  workerId: string;
}

/**
 * Verifies that a job is still the active, claimed job for a campaign and that
 * the calling worker still owns the lease. Returns the job if valid, null
 * otherwise. Used before committing data to prevent stale workers from
 * overwriting a newer import's results.
 */
export async function verifyJobOwnership(
  input: VerifyJobInput,
): Promise<Job | null> {
  const db = getDb();

  const [job] = await db
    .select()
    .from(jobs)
    .where(
      and(
        eq(jobs.id, input.jobId),
        eq(jobs.campaignId, input.campaignId),
        eq(jobs.lockedBy, input.workerId),
        sql`status = 'running'`,
        sql`locked_at IS NOT NULL`,
        sql`locked_at >= now() - interval '10 minutes'`,
      ),
    )
    .limit(1);

  return job ?? null;
}

/**
 * Locks the job row with `SELECT ... FOR UPDATE` inside a transaction and
 * verifies that the caller still owns the lease. Returns the locked job or
 * null if ownership cannot be verified. This prevents another worker from
 * claiming or invalidating the job until the calling transaction completes.
 */
export async function lockJob(
  tx: TxLike,
  input: VerifyJobInput,
): Promise<Job | null> {
  const result = await tx.execute(sql`
    SELECT * FROM ${jobs}
    WHERE id = ${input.jobId}
      AND campaign_id = ${input.campaignId}
      AND locked_by = ${input.workerId}
      AND status = 'running'
      AND locked_at IS NOT NULL
      AND locked_at >= now() - interval '10 minutes'
    FOR UPDATE
  `);

  return (result.rows[0] as Job) ?? null;
}

/**
 * Releases a job lease without completing it. Sets status back to 'queued'
 * and clears the lock so another worker can claim it. Used when a worker
 * decides not to proceed with an import it previously claimed.
 */
export async function releaseJobLock(jobId: string): Promise<void> {
  const db = getDb();

  await db
    .update(jobs)
    .set({
      status: "queued",
      lockedAt: null,
      lockedBy: null,
      updatedAt: new Date(),
    })
    .where(eq(jobs.id, jobId));
}

/**
 * Creates a new job for a campaign. Before inserting, recovers stale jobs
 * whose lease has genuinely expired:
 *   - running jobs whose locked_at is older than 10 minutes (crashed worker)
 *   - queued jobs whose created_at is older than 10 minutes (never claimed)
 *
 * Any remaining active job (queued/running/paused) is a deliberate conflict:
 * the caller receives an `AppError("CONFLICT")` instead of a raw database
 * constraint error. Paused jobs are never recovered because a pause is an
 * explicit user action and must be resumed via resumeJob().
 *
 * The UPDATE statements acquire row locks, serializing against any import
 * transaction holding the same job row via SELECT ... FOR UPDATE. After
 * waiting, PostgreSQL re-evaluates the recovery condition against the
 * committed row state, so a live import that just completed will not be
 * recovered.
 */
export async function createJob(input: CreateJobInput): Promise<Job> {
  const db = getDb();

  return db.transaction(async (tx) => {
    // Acquire a transaction-scoped campaign advisory lock so that job creation
    // serializes against concurrent file/ICP mutations on the same campaign.
    await acquireCampaignLockAndAssertNoActiveJob(tx, input.campaignId);

    // Recover expired running jobs: worker crashed and lease expired.
    // The row lock serializes against concurrent import transactions.
    await tx.execute(sql`
      UPDATE jobs
      SET status = 'failed',
          locked_at = NULL,
          locked_by = NULL,
          last_error = 'Job lease expired: previous worker did not complete in time',
          updated_at = NOW()
      WHERE campaign_id = ${input.campaignId}
        AND status = 'running'
        AND locked_at IS NOT NULL
        AND locked_at < NOW() - INTERVAL '10 minutes'
    `);

    // Recover abandoned queued jobs: job was created but never claimed
    // before the 10-minute timeout (crashed between createJob and claimJob).
    await tx.execute(sql`
      UPDATE jobs
      SET status = 'failed',
          last_error = 'Job abandoned: never claimed by a worker',
          updated_at = NOW()
      WHERE campaign_id = ${input.campaignId}
        AND status = 'queued'
        AND created_at < NOW() - INTERVAL '10 minutes'
    `);

    // A live or paused job still exists after stale recovery. Do not insert a
    // second active row and do not overwrite a paused job.
    const [active] = await tx
      .select({ status: jobs.status })
      .from(jobs)
      .where(
        and(
          eq(jobs.campaignId, input.campaignId),
          sql`status in ('queued', 'running', 'paused')`,
        ),
      )
      .limit(1);

    if (active) {
      throw new AppError(
        "CONFLICT",
        activeJobConflictMessage(active.status),
      );
    }

    let job: Job | null = null;

    try {
      const rows = await tx
        .insert(jobs)
        .values({
          campaignId: input.campaignId,
          stage: input.stage,
          status: "queued",
          attempts: 0,
          runAfter: new Date(),
        })
        .returning();
      job = rows[0] ?? null;
    } catch (error) {
      // Close the race between the check above and the insert.
      if (isActiveJobConstraintError(error)) {
        throw new AppError("CONFLICT", activeJobConflictMessage());
      }
      throw error;
    }

    if (!job) {
      throw new AppError(
        "INTERNAL_ERROR",
        "The job could not be created. Please try again.",
      );
    }

    await tx.insert(processingEvents).values({
      campaignId: input.campaignId,
      stage: input.stage,
      level: "info",
      message: `Job created for stage ${input.stage}`,
      metadata: { jobId: job.id },
    });

    return job;
  });
}

/**
 * Marks a queued job as failed when the caller created it but could not claim
 * it. Guarded on `status = 'queued'` and `locked_by IS NULL`, so it can never
 * overwrite a lease owned by another worker.
 */
export async function failUnclaimedJob(
  jobId: string,
  lastError: string,
): Promise<void> {
  const db = getDb();

  await db
    .update(jobs)
    .set({
      status: "failed",
      lockedAt: null,
      lockedBy: null,
      lastError: lastError.slice(0, 2_000),
      updatedAt: new Date(),
    })
    .where(
      and(
        eq(jobs.id, jobId),
        eq(jobs.status, "queued"),
        isNull(jobs.lockedBy),
      ),
    );
}

/**
 * Claims the next runnable job for a campaign using a lease. Returns null if
 * no job is claimable. Uses `FOR UPDATE SKIP LOCKED` so concurrent workers
 * never claim the same job.
 */
export async function claimJob(
  campaignId: string,
  lockedBy: string,
): Promise<Job | null> {
  const db = getDb();

  const [job] = await db
    .update(jobs)
    .set({
      status: "running",
      lockedAt: new Date(),
      lockedBy,
      attempts: sql`${jobs.attempts} + 1`,
      updatedAt: new Date(),
    })
    .where(
      and(
        eq(jobs.campaignId, campaignId),
        sql`status in ('queued', 'running')`,
        sql`(locked_at IS NULL OR locked_at < now() - interval '10 minutes')`,
      ),
    )
    .returning();

  return job ?? null;
}

/**
 * Releases the job lock and marks it completed or failed.
 */
export interface CompleteJobInput {
  jobId: string;
  status: "completed" | "failed";
  lastError?: string;
  lastProcessedRow?: number;
  workerId: string;
}

/**
 * Completes or fails a job only if it is still owned by the given worker.
 * workerId is mandatory: every completion or failure update must include
 * both the job ID and expected worker ID in its WHERE condition.
 * Prevents a stale worker from marking a newer job as completed or failed.
 */
export async function completeJob(input: CompleteJobInput): Promise<void> {
  const db = getDb();

  await db
    .update(jobs)
    .set({
      status: input.status,
      lockedAt: null,
      lockedBy: null,
      lastError: input.lastError ?? null,
      lastProcessedRow: input.lastProcessedRow ?? null,
      updatedAt: new Date(),
    })
    .where(
      and(
        eq(jobs.id, input.jobId),
        eq(jobs.lockedBy, input.workerId),
      ),
    );
}

/**
 * Claims a job for a qualification tick. Unlike `claimJob`, this does not
 * increment `attempts`: a tick is a continuation of one logical run, not a new
 * retry. A fresh lease owned by another tick is left alone.
 */
export async function claimJobForTick(
  campaignId: string,
  lockedBy: string,
): Promise<Job | null> {
  const db = getDb();

  const [job] = await db
    .update(jobs)
    .set({
      status: "running",
      lockedAt: new Date(),
      lockedBy,
      updatedAt: new Date(),
    })
    .where(
      and(
        eq(jobs.campaignId, campaignId),
        sql`run_after <= NOW()`,
        sql`(
          status = 'queued'
          OR (
            status = 'running'
            AND (locked_at IS NULL OR locked_at < NOW() - INTERVAL '10 minutes')
          )
        )`,
      ),
    )
    .returning();

  return job ?? null;
}

/**
 * Releases a tick lease so the next client tick can claim it. Only the worker
 * that owns the lease may release it.
 */
export async function releaseJobForTick(
  jobId: string,
  workerId: string,
): Promise<void> {
  const db = getDb();

  await db
    .update(jobs)
    .set({
      status: "queued",
      lockedAt: null,
      lockedBy: null,
      updatedAt: new Date(),
    })
    .where(
      and(
        eq(jobs.id, jobId),
        eq(jobs.lockedBy, workerId),
        eq(jobs.status, "running"),
      ),
    );
}

/**
 * Gets the active job for a campaign, if any.
 */
export async function getActiveJob(campaignId: string): Promise<Job | null> {
  const db = getDb();

  const [job] = await db
    .select()
    .from(jobs)
    .where(
      and(
        eq(jobs.campaignId, campaignId),
        sql`status in ('queued', 'running', 'paused')`,
      ),
    )
    .orderBy(desc(jobs.createdAt))
    .limit(1);

  return job ?? null;
}

/**
 * Returns campaigns whose jobs are eligible for worker-driven processing.
 *
 * Eligible jobs are:
 *   - `queued` jobs that have never been claimed, or
 *   - `running` jobs whose lease has expired (>10 minutes).
 *
 * `paused` jobs are deliberately excluded: a pause is an explicit user action
 * and must be resumed via `resumeJob()`, never automatically by the worker.
 *
 * Results are ordered by creation time and capped at `limit` so a single
 * worker invocation processes a bounded number of campaigns, staying within
 * serverless function execution limits.
 */
export interface EligibleCampaignJob {
  campaignId: string;
  jobId: string;
  status: string;
}

export async function getEligibleCampaignJobs(
  limit = 10,
): Promise<EligibleCampaignJob[]> {
  const db = getDb();

  const rows = await db.execute(sql`
    SELECT campaign_id AS "campaignId", id AS "jobId", status
    FROM ${jobs}
    WHERE status = 'queued'
       OR (
         status = 'running'
         AND locked_at IS NOT NULL
         AND locked_at < NOW() - INTERVAL '10 minutes'
       )
    ORDER BY created_at
    LIMIT ${limit}
  `);

  return (rows.rows as unknown as EligibleCampaignJob[]) ?? [];
}

/**
 * Reschedules a running job for retry after a transient failure.
 *
 * Returns the job to `queued`, clears the lease (ownership-guarded), sets
 * `run_after` using exponential backoff, and increments `attempts`. Returns
 * null when attempts are exhausted or the ownership guard fails, so the
 * caller can mark the job failed instead.
 *
 * The backoff starts at 30 seconds and doubles with each attempt, capped at
 * 10 minutes: 30s, 60s, 120s, 240s, 480s.
 */
export interface RescheduleJobResult {
  jobId: string;
  attempts: number;
  runAfter: Date;
  rescheduled: boolean;
}

export async function rescheduleJobForRetry(
  jobId: string,
  campaignId: string,
  workerId: string,
  attempts: number,
  maxAttempts: number,
  lastError: string,
): Promise<RescheduleJobResult | null> {
  const db = getDb();

  // Do not retry when attempts are exhausted.
  if (attempts >= maxAttempts) {
    return null;
  }

  const nextAttempts = attempts + 1;
  // Exponential backoff: 30s, 60s, 120s, 240s, 480s, capped at 10 minutes.
  const backoffMs = Math.min(30_000 * 2 ** attempts, 600_000);
  const runAfter = new Date(Date.now() + backoffMs);

  const [job] = await db
    .update(jobs)
    .set({
      status: "queued",
      lockedAt: null,
      lockedBy: null,
      attempts: nextAttempts,
      runAfter,
      lastError,
      updatedAt: new Date(),
    })
    .where(
      and(
        eq(jobs.id, jobId),
        eq(jobs.campaignId, campaignId),
        eq(jobs.lockedBy, workerId),
        eq(jobs.status, "running"),
      ),
    )
    .returning();

  if (!job) {
    return null;
  }

  return {
    jobId: job.id,
    attempts: nextAttempts,
    runAfter,
    rescheduled: true,
  };
}

/**
 * Gets the most recent job for a campaign, regardless of status.
 */
export async function getLatestJob(campaignId: string): Promise<Job | null> {
  const db = getDb();

  const [job] = await db
    .select()
    .from(jobs)
    .where(eq(jobs.campaignId, campaignId))
    .orderBy(desc(jobs.createdAt))
    .limit(1);

  return job ?? null;
}

/**
 * Pauses the active job for a campaign.
 */
export async function pauseJob(campaignId: string): Promise<boolean> {
  const db = getDb();

  const [job] = await db
    .update(jobs)
    .set({ status: "paused", lockedAt: null, lockedBy: null, updatedAt: new Date() })
    .where(
      and(
        eq(jobs.campaignId, campaignId),
        sql`status in ('queued', 'running')`,
      ),
    )
    .returning();

  return Boolean(job);
}

/**
 * Resumes a paused job for a campaign.
 */
export async function resumeJob(campaignId: string): Promise<boolean> {
  const db = getDb();

  const [job] = await db
    .update(jobs)
    .set({ status: "queued", lockedAt: null, lockedBy: null, updatedAt: new Date() })
    .where(
      and(
        eq(jobs.campaignId, campaignId),
        eq(jobs.status, "paused"),
      ),
    )
    .returning();

  return Boolean(job);
}
