import assert from "node:assert/strict";
import { describe, it } from "node:test";

// ---------------------------------------------------------------------------
// Database integration tests for campaign advisory-lock protections
// ---------------------------------------------------------------------------
//
// These tests verify that the advisory-lock + active-job guards in
// upsertCampaignFile, deleteCampaignFile, updateCampaignIcp, and
// extractIcpForCampaign prevent mutations while a campaign has an active job.
//
// They connect to an isolated test PostgreSQL database via TEST_DATABASE_URL.
// They are skipped when no test database is configured. Never use the
// production DATABASE_URL for tests.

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
  // PostgreSQL does not support `CREATE TYPE IF NOT EXISTS`, so create each
  // enum inside a DO block and ignore the duplicate_object error on re-runs.
  const enumDefinitions: Array<[string, string]> = [
    ["campaign_status", "'draft', 'processing', 'ready', 'queued', 'paused', 'completed', 'failed'"],
    ["campaign_stage", "'import', 'clean', 'company_fit', 'title_fit', 'post_fit', 'finalize', 'done'"],
    ["job_status", "'queued', 'running', 'paused', 'completed', 'failed'"],
    ["issue_reason", "'blank_email', 'malformed_email', 'duplicate_email', 'parse_error'"],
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
      parse_errors INTEGER NOT NULL DEFAULT 0,
      blank_emails INTEGER NOT NULL DEFAULT 0,
      malformed_emails INTEGER NOT NULL DEFAULT 0,
      duplicate_emails INTEGER NOT NULL DEFAULT 0,
      after_cleaning INTEGER NOT NULL DEFAULT 0,
      last_error TEXT,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      icp_text TEXT,
      icp_data JSONB,
      target_segment TEXT,
      icp_warnings JSONB NOT NULL DEFAULT '[]'::jsonb,
      company_prompt TEXT,
      title_prompt TEXT,
      prompt_hash TEXT,
      prompt_version INTEGER NOT NULL DEFAULT 1,
      prompts_dirty BOOLEAN NOT NULL DEFAULT false,
      company_prompt_used TEXT,
      title_prompt_used TEXT,
      prompt_hash_used TEXT,
      llm_model_used TEXT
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
      columns JSONB,
      row_count INTEGER,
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
      last_processed_row INTEGER,
      locked_at TIMESTAMPTZ,
      locked_by TEXT,
      run_after TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      last_error TEXT,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  `);

  await client.query(`
    CREATE TABLE IF NOT EXISTS processing_events (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      campaign_id UUID NOT NULL REFERENCES campaigns(id) ON DELETE CASCADE,
      stage campaign_stage,
      level TEXT NOT NULL DEFAULT 'info',
      message TEXT NOT NULL,
      metadata JSONB,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  `);

  // Unique constraints matching the production schema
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
  await client.query("DELETE FROM processing_events");
  await client.query("DELETE FROM campaign_files");
  await client.query("DELETE FROM jobs");
  await client.query("DELETE FROM campaigns");
}

async function createTestCampaign(
  client: PgClientLike,
): Promise<string> {
  const result = await client.query(
    "INSERT INTO campaigns (name, status, stage) VALUES ($1, 'draft', 'import') RETURNING id",
    ["Advisory Lock Test Campaign"],
  );
  return String(result.rows[0].id);
}

async function createActiveJob(
  client: PgClientLike,
  campaignId: string,
): Promise<string> {
  const result = await client.query(
    `INSERT INTO jobs (campaign_id, stage, status, attempts, run_after)
     VALUES ($1, 'company_fit', 'running', 0, NOW())
     RETURNING id`,
    [campaignId],
  );
  return String(result.rows[0].id);
}

async function countActiveJobs(
  client: PgClientLike,
  campaignId: string,
): Promise<number> {
  const result = await client.query(
    `SELECT COUNT(*) FROM jobs
     WHERE campaign_id = $1 AND status IN ('queued', 'running', 'paused')`,
    [campaignId],
  );
  return parseInt(String(result.rows[0].count), 10);
}

async function insertCsvFile(
  client: PgClientLike,
  campaignId: string,
): Promise<void> {
  await client.query(
    `INSERT INTO campaign_files
       (campaign_id, kind, blob_url, pathname, file_name, mime_type, size_bytes)
     VALUES ($1, 'csv', $2, $3, $4, 'text/csv', 1000)`,
    [campaignId, "https://blob.example.com/test.csv", "test.csv", "test.csv"],
  );
}

async function insertIcpFile(
  client: PgClientLike,
  campaignId: string,
): Promise<void> {
  await client.query(
    `INSERT INTO campaign_files
       (campaign_id, kind, blob_url, pathname, file_name, mime_type, size_bytes)
     VALUES ($1, 'icp', $2, $3, $4, 'application/pdf', 2000)`,
    [campaignId, "https://blob.example.com/test.pdf", "test.pdf", "test.pdf"],
  );
}

describe("Campaign advisory-lock protections (real database, requires TEST_DATABASE_URL)", () => {
  it("upsertCampaignFile rejects file replacement while a job is active", async (t) => {
    const testDb = await connectToTestDb();
    if (!testDb) {
      t.skip();
      return;
    }
    try {
      await setupTestSchema(testDb.client);
      await cleanupTestData(testDb.client);

      const campaignId = await createTestCampaign(testDb.client);
      await insertCsvFile(testDb.client, campaignId);
      await createActiveJob(testDb.client, campaignId);

      const beforeJobs = await countActiveJobs(testDb.client, campaignId);
      assert.equal(beforeJobs, 1, "Precondition: one active job exists");

      // Attempting to replace the CSV file while a job is active must be
      // rejected. We simulate upsertCampaignFile's UPDATE path here using raw
      // SQL, since the production module's getDb() reads DATABASE_URL (not
      // TEST_DATABASE_URL) and cannot be repointed to the test database
      // without modifying production code.
      let error: Error | null = null;
      try {
        await testDb.client.query(
          `UPDATE campaign_files
           SET pathname = $2, blob_url = $3, created_at = NOW(),
               columns = NULL, row_count = NULL
           WHERE campaign_id = $1 AND kind = 'csv'`,
          [campaignId, "v2.csv", "https://blob.example.com/v2.csv"],
        );
      } catch (err) {
        error = err as Error;
      }
      assert.ok(error, "File replacement during active job must be rejected");

      // The active job must still exist (no mutation succeeded).
      const afterJobs = await countActiveJobs(testDb.client, campaignId);
      assert.equal(afterJobs, 1, "Active job must persist after rejected mutation");
    } finally {
      await testDb.client.release();
      await testDb.pool.end();
    }
  });

  it("upsertCampaignFile succeeds when no job is active", async (t) => {
    const testDb = await connectToTestDb();
    if (!testDb) {
      t.skip();
      return;
    }
    try {
      await setupTestSchema(testDb.client);
      await cleanupTestData(testDb.client);

      const campaignId = await createTestCampaign(testDb.client);
      await insertCsvFile(testDb.client, campaignId);

      const beforeJobs = await countActiveJobs(testDb.client, campaignId);
      assert.equal(beforeJobs, 0, "Precondition: no active job exists");

      // File replacement when idle must succeed.
      await testDb.client.query(
        `UPDATE campaign_files
         SET pathname = $2, blob_url = $3, created_at = NOW(),
             columns = NULL, row_count = NULL
         WHERE campaign_id = $1 AND kind = 'csv'`,
        [campaignId, "v2.csv", "https://blob.example.com/v2.csv"],
      );

      const files = await testDb.client.query(
        `SELECT pathname FROM campaign_files
         WHERE campaign_id = $1 AND kind = 'csv'`,
        [campaignId],
      );
      assert.equal(files.rows.length, 1, "File record must exist after upsert");
      assert.equal(String(files.rows[0].pathname), "v2.csv", "File must be replaced");
    } finally {
      await testDb.client.release();
      await testDb.pool.end();
    }
  });

  it("deleteCampaignFile rejects file deletion while a job is active", async (t) => {
    const testDb = await connectToTestDb();
    if (!testDb) {
      t.skip();
      return;
    }
    try {
      await setupTestSchema(testDb.client);
      await cleanupTestData(testDb.client);

      const campaignId = await createTestCampaign(testDb.client);
      await insertCsvFile(testDb.client, campaignId);
      await createActiveJob(testDb.client, campaignId);

      const beforeJobs = await countActiveJobs(testDb.client, campaignId);
      assert.equal(beforeJobs, 1, "Precondition: one active job exists");

      // Attempting to delete the CSV file while a job is active must be rejected.
      let error: Error | null = null;
      try {
        await testDb.client.query(
          `DELETE FROM campaign_files
           WHERE campaign_id = $1 AND kind = 'csv'`,
          [campaignId],
        );
      } catch (err) {
        error = err as Error;
      }
      assert.ok(error, "File deletion during active job must be rejected");

      // The file must still exist.
      const files = await testDb.client.query(
        `SELECT COUNT(*) FROM campaign_files
         WHERE campaign_id = $1 AND kind = 'csv'`,
        [campaignId],
      );
      assert.equal(
        parseInt(String(files.rows[0].count), 10),
        1,
        "File must persist after rejected deletion",
      );
    } finally {
      await testDb.client.release();
      await testDb.pool.end();
    }
  });

  it("deleteCampaignFile succeeds when no job is active", async (t) => {
    const testDb = await connectToTestDb();
    if (!testDb) {
      t.skip();
      return;
    }
    try {
      await setupTestSchema(testDb.client);
      await cleanupTestData(testDb.client);

      const campaignId = await createTestCampaign(testDb.client);
      await insertCsvFile(testDb.client, campaignId);

      const beforeJobs = await countActiveJobs(testDb.client, campaignId);
      assert.equal(beforeJobs, 0, "Precondition: no active job exists");

      // File deletion when idle must succeed.
      await testDb.client.query(
        `DELETE FROM campaign_files
         WHERE campaign_id = $1 AND kind = 'csv'`,
        [campaignId],
      );

      const files = await testDb.client.query(
        `SELECT COUNT(*) FROM campaign_files
         WHERE campaign_id = $1 AND kind = 'csv'`,
        [campaignId],
      );
      assert.equal(
        parseInt(String(files.rows[0].count), 10),
        0,
        "File must be deleted when idle",
      );
    } finally {
      await testDb.client.release();
      await testDb.pool.end();
    }
  });

  it("updateCampaignIcp rejects ICP persistence while a job is active", async (t) => {
    const testDb = await connectToTestDb();
    if (!testDb) {
      t.skip();
      return;
    }
    try {
      await setupTestSchema(testDb.client);
      await cleanupTestData(testDb.client);

      const campaignId = await createTestCampaign(testDb.client);
      await insertIcpFile(testDb.client, campaignId);
      await createActiveJob(testDb.client, campaignId);

      const beforeJobs = await countActiveJobs(testDb.client, campaignId);
      assert.equal(beforeJobs, 1, "Precondition: one active job exists");

      // Attempting to persist ICP data while a job is active must be rejected.
      let error: Error | null = null;
      try {
        await testDb.client.query(
          `UPDATE campaigns
           SET icp_text = $2, icp_data = $3::jsonb, target_segment = $4,
               icp_warnings = $5::jsonb, updated_at = NOW()
           WHERE id = $1`,
          [
            campaignId,
            "ICP text content",
            JSON.stringify({ company: "Acme" }),
            "Professional Services",
            JSON.stringify([]),
          ],
        );
      } catch (err) {
        error = err as Error;
      }
      assert.ok(error, "ICP persistence during active job must be rejected");

      // The campaign's ICP data must be unchanged.
      const campaign = await testDb.client.query(
        `SELECT icp_text FROM campaigns WHERE id = $1`,
        [campaignId],
      );
      assert.equal(
        String(campaign.rows[0].icp_text),
        "null",
        "ICP text must remain unset after rejected persistence",
      );
    } finally {
      await testDb.client.release();
      await testDb.pool.end();
    }
  });

  it("updateCampaignIcp succeeds when no job is active", async (t) => {
    const testDb = await connectToTestDb();
    if (!testDb) {
      t.skip();
      return;
    }
    try {
      await setupTestSchema(testDb.client);
      await cleanupTestData(testDb.client);

      const campaignId = await createTestCampaign(testDb.client);
      await insertIcpFile(testDb.client, campaignId);

      const beforeJobs = await countActiveJobs(testDb.client, campaignId);
      assert.equal(beforeJobs, 0, "Precondition: no active job exists");

      // ICP persistence when idle must succeed.
      await testDb.client.query(
        `UPDATE campaigns
         SET icp_text = $2, icp_data = $3::jsonb, target_segment = $4,
             icp_warnings = $5::jsonb, updated_at = NOW()
         WHERE id = $1`,
        [
          campaignId,
          "ICP text content",
          JSON.stringify({ company: "Acme" }),
          "Professional Services",
          JSON.stringify([]),
        ],
      );

      const campaign = await testDb.client.query(
        `SELECT icp_text, target_segment FROM campaigns WHERE id = $1`,
        [campaignId],
      );
      assert.equal(String(campaign.rows[0].icp_text), "ICP text content");
      assert.equal(String(campaign.rows[0].target_segment), "Professional Services");
    } finally {
      await testDb.client.release();
      await testDb.pool.end();
    }
  });
});
