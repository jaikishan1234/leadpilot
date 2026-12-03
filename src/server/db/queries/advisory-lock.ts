import "server-only";

import { sql } from "drizzle-orm";

import { activeJobConflictMessage } from "../../../lib/jobs/conflict.ts";
import { AppError } from "../../../server/errors.ts";

type TxLike = {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  execute: (query: any) => Promise<{ rows: unknown[] }>;
};

/**
 * Acquire a transaction-scoped PostgreSQL advisory lock for a campaign and
 * assert that no active (queued/running/paused) job exists.
 *
 * `pg_advisory_xact_lock` releases automatically when the transaction commits
 * or rolls back, so this serializes file/ICP mutations with job startup
 * without requiring any schema migration. The lock key is derived from the
 * campaign id so all operations on the same campaign serialize on the same
 * lock, while different campaigns can proceed concurrently.
 */
export async function acquireCampaignLockAndAssertNoActiveJob(
  tx: TxLike,
  campaignId: string,
): Promise<void> {
  // Transaction-scoped advisory lock: auto-released on commit/rollback.
  await tx.execute(
    sql`SELECT pg_advisory_xact_lock(hashtext(${campaignId})::bigint)`,
  );

  // Check for active jobs while holding the lock, so a concurrent createJob
  // or file mutation cannot slip in between the check and the mutation.
  const result = await tx.execute(sql`
    SELECT status FROM jobs
    WHERE campaign_id = ${campaignId}
      AND status IN ('queued', 'running', 'paused')
    LIMIT 1
  `);

  const [row] = result.rows as Array<{ status: string }> ?? [];
  if (row) {
    throw new AppError(
      "CONFLICT",
      activeJobConflictMessage(row.status),
    );
  }
}
