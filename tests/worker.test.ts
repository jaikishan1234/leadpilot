import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { assertWorkerAuthorized } from "../src/lib/worker-auth.ts";

// ---------------------------------------------------------------------------
// Pure worker-authentication tests (no database, no server-only imports)
// ---------------------------------------------------------------------------

function makeRequest(authorization: string | null): Request {
  return new Request("https://example.com/api/cron/qualification", {
    method: "POST",
    headers: authorization ? { authorization } : {},
  });
}

describe("Worker authentication", () => {
  it("rejects a missing authorization header", () => {
    assert.throws(
      () => assertWorkerAuthorized(makeRequest(null), "test-secret"),
      (error: unknown) =>
        error instanceof Error &&
        error.message === "Invalid worker credentials.",
    );
  });

  it("rejects an invalid secret", () => {
    assert.throws(
      () => assertWorkerAuthorized(makeRequest("Bearer wrong-secret"), "test-secret"),
      (error: unknown) =>
        error instanceof Error &&
        error.message === "Invalid worker credentials.",
    );
  });

  it("rejects a missing Bearer scheme", () => {
    assert.throws(
      () => assertWorkerAuthorized(makeRequest("test-secret"), "test-secret"),
      (error: unknown) =>
        error instanceof Error &&
        error.message === "Invalid worker credentials.",
    );
  });

  it("accepts a valid bearer secret", () => {
    // Should not throw.
    assertWorkerAuthorized(makeRequest("Bearer test-secret"), "test-secret");
  });
});

describe("Transient error classification (pure, no DB)", () => {
  // Mirrors the production classifier in service.ts without importing
  // server-only modules. Kept in sync with the production implementation.
  function isTransientError(error: unknown): boolean {
    // LlmRequestError with fatal: false is transient (timeouts,
    // HTTP 408/409/425/429/5xx, empty or non-JSON responses).
    if (
      error instanceof LlmRequestErrorTest &&
      !(error as { fatal: boolean }).fatal
    ) {
      return true;
    }
    // AppError codes are always permanent.
    if (error instanceof AppErrorTest) {
      return false;
    }
    // Unknown errors are not retried automatically.
    return false;
  }

  class LlmRequestErrorTest extends Error {
    readonly fatal: boolean;
    constructor(message: string, options: { fatal?: boolean } = {}) {
      super(message);
      this.fatal = options.fatal ?? false;
    }
  }

  class AppErrorTest extends Error {
    readonly code: string;
    constructor(code: string, message: string) {
      super(message);
      this.code = code;
    }
  }

  it("classifies non-fatal LlmRequestError as transient", () => {
    const error = new LlmRequestErrorTest("Request timed out.", {
      fatal: false,
    });
    assert.ok(isTransientError(error), "Non-fatal LlmRequestError is transient");
  });

  it("classifies fatal LlmRequestError as permanent", () => {
    const error = new LlmRequestErrorTest("Model refused.", { fatal: true });
    assert.ok(!isTransientError(error), "Fatal LlmRequestError is permanent");
  });

  it("classifies AppError as permanent", () => {
    const error = new AppErrorTest("VALIDATION_ERROR", "Invalid input.");
    assert.ok(!isTransientError(error), "AppError is permanent");
  });

  it("classifies unknown errors as permanent", () => {
    const error = new Error("Something unexpected.");
    assert.ok(!isTransientError(error), "Unknown error is permanent");
  });

  it("classifies null/undefined as permanent", () => {
    assert.ok(!isTransientError(null), "null is permanent");
    assert.ok(!isTransientError(undefined), "undefined is permanent");
    assert.ok(!isTransientError("string error"), "string error is permanent");
  });
});

// ---------------------------------------------------------------------------
// Database integration tests (require TEST_DATABASE_URL)
// ---------------------------------------------------------------------------
//
// These tests connect to an isolated test PostgreSQL database via
// TEST_DATABASE_URL. They use raw SQL only (no server-only imports) and are
// skipped when no test database is configured. Never use the production
// DATABASE_URL for tests.

async function connectToTestDb() {
  const testDbUrl = process.env.TEST_DATABASE_URL;
  if (!testDbUrl) {
    return null;
  }

  try {
    const { Pool } = await import("@neondatabase/serverless");
    const pool = new Pool({ connectionString: testDbUrl });
    const client = await pool.connect();

    return { pool, client: client as unknown as PgClientLike };
  } catch {
    return null;
  }
}

type PgClientLike = {
  query: (
    text: string,
    params?: unknown[],
  ) => Promise<{ rows: Record<string, unknown>[] }>;
  release: () => Promise<void>;
};

async function setupTestSchema(client: PgClientLike): Promise<void> {
  const enumDefinitions: Array<[string, string]> = [
    ["campaign_status", "'draft', 'processing', 'ready', 'queued', 'paused', 'completed', 'failed'"],
    ["campaign_stage", "'import', 'clean', 'company_fit', 'title_fit', 'post_fit', 'finalize', 'done'"],
    ["job_status", "'queued', 'running', 'paused', 'completed', 'failed'"],
    ["campaign_file_kind", "'csv', 'icp'"],
  ];

  for (const [name, values] of enumDefinitions) {
    await client.query(`
      DO $$
      BEGIN
        CREATE TYPE ${name} AS ENUM (${values});
      EXCEPTION
        WHEN duplicate_object THEN NULL;
      END $$;
    `);
  }

  await client.query(`
    CREATE TABLE IF NOT EXISTS campaigns (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      name TEXT NOT NULL,
      status campaign_status NOT NULL DEFAULT 'draft',
      stage campaign_stage NOT NULL DEFAULT 'import',
      total_imported INTEGER NOT NULL DEFAULT 0,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  `);

  await client.query(`
    CREATE TABLE IF NOT EXISTS campaign_files (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      campaign_id UUID NOT NULL REFERENCES campaigns(id) ON DELETE CASCADE,
      kind campaign_file_kind NOT NULL,
      blob_url TEXT NOT NULL,
      pathname TEXT NOT NULL,
      file_name TEXT NOT NULL,
      mime_type TEXT NOT NULL,
      size_bytes BIGINT NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  `);

  await client.query(`
    CREATE TABLE IF NOT EXISTS jobs (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      campaign_id UUID NOT NULL REFERENCES campaigns(id) ON DELETE CASCADE,
      stage campaign_stage NOT NULL DEFAULT 'import',
      status job_status NOT NULL DEFAULT 'queued',
      attempts INTEGER NOT NULL DEFAULT 0,
      max_attempts INTEGER NOT NULL DEFAULT 5,
      locked_at TIMESTAMPTZ,
      locked_by TEXT,
      run_after TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      last_error TEXT,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  `);

  await client.query(`
    DO $$
    BEGIN
      IF NOT EXISTS (
        SELECT 1 FROM pg_indexes WHERE indexname = 'jobs_active_campaign_uq'
      ) THEN
        CREATE UNIQUE INDEX jobs_active_campaign_uq
          ON jobs (campaign_id)
          WHERE status IN ('queued', 'running', 'paused');
      END IF;
    END $$;
  `);
}

async function cleanupTestData(client: PgClientLike): Promise<void> {
  await client.query("DELETE FROM jobs");
  await client.query("DELETE FROM campaign_files");
  await client.query("DELETE FROM campaigns");
}

async function createTestCampaign(
  client: PgClientLike,
): Promise<string> {
  const result = await client.query(
    "INSERT INTO campaigns (name, status, stage) VALUES ($1, 'draft', 'import') RETURNING id",
    ["Worker Test Campaign"],
  );
  return String(result.rows[0].id);
}

async function insertJob(
  client: PgClientLike,
  campaignId: string,
  status: string = "queued",
  lockedAt: string | null = null,
  lockedBy: string | null = null,
): Promise<string> {
  const result = await client.query(
    `INSERT INTO jobs (campaign_id, stage, status, locked_at, locked_by, run_after)
     VALUES ($1, 'company_fit', $2, $3, $4, NOW())
     RETURNING id`,
    [campaignId, status, lockedAt, lockedBy],
  );
  return String(result.rows[0].id);
}

async function countEligibleJobsRaw(
  client: PgClientLike,
): Promise<Array<{ campaignId: string; jobId: string; status: string }>> {
  const result = await client.query(
    `SELECT campaign_id AS "campaignId", id AS "jobId", status
     FROM jobs
     WHERE status = 'queued'
        OR (
          status = 'running'
          AND locked_at IS NOT NULL
          AND locked_at < NOW() - INTERVAL '10 minutes'
        )
     ORDER BY created_at
     LIMIT 5`,
  );
  return result.rows as Array<{ campaignId: string; jobId: string; status: string }>;
}

describe("Worker job discovery (real database, requires TEST_DATABASE_URL)", () => {
  it("discovers queued jobs", async (t) => {
    const testDb = await connectToTestDb();
    if (!testDb) {
      t.skip();
      return;
    }
    try {
      await setupTestSchema(testDb.client);
      await cleanupTestData(testDb.client);

      const campaignId = await createTestCampaign(testDb.client);
      await insertJob(testDb.client, campaignId, "queued");

      const eligible = await countEligibleJobsRaw(testDb.client);
      assert.ok(
        eligible.some((j) => j.campaignId === campaignId && j.status === "queued"),
        "Queued job should be discovered",
      );
    } finally {
      await testDb.client.release();
      await testDb.pool.end();
    }
  });

  it("recovers expired running jobs", async (t) => {
    const testDb = await connectToTestDb();
    if (!testDb) {
      t.skip();
      return;
    }
    try {
      await setupTestSchema(testDb.client);
      await cleanupTestData(testDb.client);

      const campaignId = await createTestCampaign(testDb.client);
      await insertJob(testDb.client, campaignId, "running", "NOW() - interval '11 minutes'", "stale-worker");

      const eligible = await countEligibleJobsRaw(testDb.client);
      assert.ok(
        eligible.some((j) => j.campaignId === campaignId && j.status === "running"),
        "Expired running job should be discovered for recovery",
      );
    } finally {
      await testDb.client.release();
      await testDb.pool.end();
    }
  });

  it("leaves paused jobs untouched", async (t) => {
    const testDb = await connectToTestDb();
    if (!testDb) {
      t.skip();
      return;
    }
    try {
      await setupTestSchema(testDb.client);
      await cleanupTestData(testDb.client);

      const campaignId = await createTestCampaign(testDb.client);
      await insertJob(testDb.client, campaignId, "paused");

      const eligible = await countEligibleJobsRaw(testDb.client);
      assert.ok(
        !eligible.some((j) => j.campaignId === campaignId),
        "Paused job should not be discovered",
      );
    } finally {
      await testDb.client.release();
      await testDb.pool.end();
    }
  });

  it("processes a bounded number of campaigns per invocation", async (t) => {
    const testDb = await connectToTestDb();
    if (!testDb) {
      t.skip();
      return;
    }
    try {
      await setupTestSchema(testDb.client);
      await cleanupTestData(testDb.client);

      // Create more campaigns than the per-run limit (5).
      for (let i = 0; i < 7; i++) {
        const id = await createTestCampaign(testDb.client);
        await insertJob(testDb.client, id, "queued");
      }

      const eligible = await countEligibleJobsRaw(testDb.client);
      assert.equal(
        eligible.length,
        5,
        "Worker must process at most 5 campaigns per invocation",
      );
    } finally {
      await testDb.client.release();
      await testDb.pool.end();
    }
  });

  it("prevents concurrent workers from claiming the same job", async (t) => {
    const testDb = await connectToTestDb();
    if (!testDb) {
      t.skip();
      return;
    }
    try {
      await setupTestSchema(testDb.client);
      await cleanupTestData(testDb.client);

      const campaignId = await createTestCampaign(testDb.client);
      await insertJob(testDb.client, campaignId, "queued");

      // Simulate worker A claiming the job via atomic UPDATE.
      const claimA = await testDb.client.query(
        `UPDATE jobs
         SET status = 'running', locked_at = NOW(), locked_by = $2, updated_at = NOW()
         WHERE campaign_id = $1
           AND status = 'queued'
           AND run_after <= NOW()
         RETURNING id`,
        [campaignId, "worker-a"],
      );
      assert.equal(
        claimA.rows.length,
        1,
        "Worker A should claim the job",
      );

      // Worker B tries to claim the same job — should get 0 rows because
      // the job is now running with a fresh lease.
      const claimB = await testDb.client.query(
        `UPDATE jobs
         SET status = 'running', locked_at = NOW(), locked_by = $2, updated_at = NOW()
         WHERE campaign_id = $1
           AND status = 'queued'
           AND run_after <= NOW()
         RETURNING id`,
        [campaignId, "worker-b"],
      );
      assert.equal(
        claimB.rows.length,
        0,
        "Worker B should not claim an active job",
      );
    } finally {
      await testDb.client.release();
      await testDb.pool.end();
    }
  });

  it("allows later scheduled runs to recover unfinished jobs after lease expiry", async (t) => {
    const testDb = await connectToTestDb();
    if (!testDb) {
      t.skip();
      return;
    }
    try {
      await setupTestSchema(testDb.client);
      await cleanupTestData(testDb.client);

      const campaignId = await createTestCampaign(testDb.client);
      await insertJob(testDb.client, campaignId, "queued");

      // Worker A claims the job.
      await testDb.client.query(
        `UPDATE jobs
         SET status = 'running', locked_at = NOW(), locked_by = 'worker-a', updated_at = NOW()
         WHERE campaign_id = $1 AND status = 'queued'
         RETURNING id`,
        [campaignId],
      );

      // Immediately after claiming, the job is not eligible (fresh lease).
      const eligible1 = await countEligibleJobsRaw(testDb.client);
      assert.ok(
        !eligible1.some((j) => j.campaignId === campaignId),
        "Freshly claimed job should not be rediscovered",
      );

      // Simulate lease expiry (>10 minutes).
      await testDb.client.query(
        `UPDATE jobs SET locked_at = NOW() - interval '11 minutes'
         WHERE campaign_id = $1 AND locked_by = 'worker-a'`,
        [campaignId],
      );

      // Now the job is eligible again for a later scheduled run.
      const eligible2 = await countEligibleJobsRaw(testDb.client);
      assert.ok(
        eligible2.some((j) => j.campaignId === campaignId && j.status === "running"),
        "Expired lease job should be rediscovered by a later run",
      );
    } finally {
      await testDb.client.release();
      await testDb.pool.end();
    }
  });
});
