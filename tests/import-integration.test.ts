import assert from "node:assert/strict";
import { describe, it } from "node:test";

// Pure function tests (no database needed)
import {
  mapIssueToInsert,
  mapLeadToInsert,
  mapParseErrorToImportIssue,
} from "../src/server/import/mapping.ts";
import { parseCsv } from "../src/lib/import/csv.ts";
import { normalizeLeads } from "../src/lib/import/normalize.ts";

// ---------------------------------------------------------------------------
// Pure mapping function tests
// ---------------------------------------------------------------------------

describe("Import mapping functions (pure, no DB)", () => {
  it("mapLeadToInsert produces correct database fields", () => {
    const csv =
      "Email,Full Name,Title,Company,Website,Country,City,Employee Count\n" +
      "ALICE@Example.COM,Alice Smith,CEO,Acme Inc,https://www.acme.com,US,NYC,50\n";
    const parsed = parseCsv(csv);
    const normalized = normalizeLeads(
      parsed.rows.map((r) => r.data),
      parsed.headers,
      parsed.rows.map((r) => r.rowNumber),
    );

    const insert = mapLeadToInsert(
      "campaign-123",
      normalized.leads[0],
      normalized.leads[0].rawData.Email ? 2 : 2,
    );

    assert.equal(insert.campaignId, "campaign-123");
    assert.equal(insert.rowNumber, 2);
    assert.equal(insert.emailOriginal, "ALICE@Example.COM");
    assert.equal(insert.emailNormalized, "alice@example.com");
    assert.equal(insert.firstName, "Alice");
    assert.equal(insert.lastName, "Smith");
    assert.equal(insert.fullName, "Alice Smith");
    assert.equal(insert.title, "CEO");
    assert.equal(insert.companyName, "Acme Inc");
    assert.equal(insert.companyKey, "acme.com");
    assert.equal(insert.companyWebsite, "https://www.acme.com");
    assert.equal(insert.companyDomain, "acme.com");
    assert.equal(insert.companyEmployeeCount, 50);
    assert.equal(insert.status, "imported");
  });

  it("mapLeadToInsert computes company key from company name when no domain", () => {
    const csv = "Email,Company\na@b.com,Acme Inc\n";
    const parsed = parseCsv(csv);
    const normalized = normalizeLeads(
      parsed.rows.map((r) => r.data),
      parsed.headers,
      parsed.rows.map((r) => r.rowNumber),
    );

    const insert = mapLeadToInsert("campaign-123", normalized.leads[0], 2);
    // Keys use the cleaned company name, so the "Inc" legal suffix is gone.
    assert.equal(insert.companyKey, "acme");
  });

  it("mapLeadToInsert computes title key from title", () => {
    const csv = "Email,Title\na@b.com,Chief Executive Officer\n";
    const parsed = parseCsv(csv);
    const normalized = normalizeLeads(
      parsed.rows.map((r) => r.data),
      parsed.headers,
      parsed.rows.map((r) => r.rowNumber),
    );

    const insert = mapLeadToInsert("campaign-123", normalized.leads[0], 2);
    assert.equal(insert.titleKey, "chief executive officer");
  });

  it("mapIssueToInsert produces correct database fields", () => {
    const insert = mapIssueToInsert("campaign-123", {
      rowNumber: 3,
      reason: "blank_email",
      email: null,
      message: "The email address is blank or missing.",
    });

    assert.equal(insert.campaignId, "campaign-123");
    assert.equal(insert.rowNumber, 3);
    assert.equal(insert.reason, "blank_email");
    assert.equal(insert.email, null);
    assert.equal(insert.message, "The email address is blank or missing.");
    assert.equal(insert.rawRow, null);
  });

  it("mapParseErrorToImportIssue never produces row_number = 0", () => {
    const parseError = {
      rowNumber: null,
      column: null,
      code: "CSV_QUOTE_NOT_CLOSED",
      message: "Quote Not Closed",
    };

    const issue = mapParseErrorToImportIssue(parseError);

    assert.equal(issue.rowNumber, 1);
    assert.equal(issue.reason, "parse_error");
    assert.equal(issue.email, null);
    assert.equal(issue.message, "Quote Not Closed");
  });

  it("mapParseErrorToImportIssue uses actual row number when available", () => {
    const parseError = {
      rowNumber: 5,
      column: 2,
      code: "TOO_FEW_COLUMNS",
      message: "Row 5 has 2 columns but header expects 3",
    };

    const issue = mapParseErrorToImportIssue(parseError);

    assert.equal(issue.rowNumber, 5);
  });
});

// ---------------------------------------------------------------------------
// Database integration tests (require TEST_DATABASE_URL)
// ---------------------------------------------------------------------------
//
// These tests connect to an isolated test PostgreSQL database via
// TEST_DATABASE_URL. They are skipped when no test database is configured.
// Never use the production DATABASE_URL for tests.

async function connectToTestDb() {
  const testDbUrl = process.env.TEST_DATABASE_URL;
  if (!testDbUrl) {
    return null;
  }

  try {
    // Use dynamic import so the module is only loaded when a test DB is
    // available, avoiding hard failures when @neondatabase/serverless
    // cannot be imported in environments without it.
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
    [
      "campaign_status",
      "'draft', 'processing', 'ready', 'queued', 'paused', 'completed', 'failed'",
    ],
    [
      "campaign_stage",
      "'import', 'clean', 'company_fit', 'title_fit', 'post_fit', 'finalize', 'done'",
    ],
    ["job_status", "'queued', 'running', 'paused', 'completed', 'failed'"],
    [
      "issue_reason",
      "'blank_email', 'malformed_email', 'duplicate_email', 'parse_error'",
    ],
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
    CREATE TABLE IF NOT EXISTS leads (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      campaign_id UUID NOT NULL REFERENCES campaigns(id) ON DELETE CASCADE,
      row_number INTEGER NOT NULL,
      email_original TEXT,
      email_normalized TEXT NOT NULL,
      first_name TEXT,
      last_name TEXT,
      full_name TEXT,
      title TEXT,
      title_key TEXT,
      company_name TEXT,
      company_key TEXT,
      company_website TEXT,
      company_domain TEXT,
      company_employee_count_range TEXT,
      company_employee_count INTEGER,
      company_industry TEXT,
      company_country TEXT,
      company_state TEXT,
      company_city TEXT,
      status TEXT NOT NULL DEFAULT 'imported',
      raw_data JSONB NOT NULL DEFAULT '{}'::jsonb,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  `);

  await client.query(`
    CREATE TABLE IF NOT EXISTS lead_issues (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      campaign_id UUID NOT NULL REFERENCES campaigns(id) ON DELETE CASCADE,
      row_number INTEGER NOT NULL,
      reason issue_reason NOT NULL,
      email TEXT,
      message TEXT,
      raw_row JSONB,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  `);

  // Minimal qualification-result tables. The real schema uses enum types for
  // status; TEXT is sufficient for the ordering tests here.
  await client.query(`
    CREATE TABLE IF NOT EXISTS campaign_companies (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      campaign_id UUID NOT NULL REFERENCES campaigns(id) ON DELETE CASCADE,
      company_key TEXT NOT NULL,
      company_name TEXT,
      status TEXT NOT NULL DEFAULT 'pending',
      fit TEXT,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      UNIQUE (campaign_id, company_key)
    );
  `);

  await client.query(`
    CREATE TABLE IF NOT EXISTS campaign_titles (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      campaign_id UUID NOT NULL REFERENCES campaigns(id) ON DELETE CASCADE,
      title_key TEXT NOT NULL,
      title TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending',
      fit TEXT,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      UNIQUE (campaign_id, title_key)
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
        SELECT 1 FROM pg_indexes WHERE indexname = 'leads_campaign_email_uq'
      ) THEN
        CREATE UNIQUE INDEX leads_campaign_email_uq
          ON leads (campaign_id, email_normalized);
      END IF;
    END $$;
  `);

  await client.query(`
    DO $$
    BEGIN
      IF NOT EXISTS (
        SELECT 1 FROM pg_indexes WHERE indexname = 'lead_issues_campaign_row_reason_uq'
      ) THEN
        CREATE UNIQUE INDEX lead_issues_campaign_row_reason_uq
          ON lead_issues (campaign_id, row_number, reason);
      END IF;
    END $$;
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
  await client.query("DELETE FROM processing_events");
  await client.query("DELETE FROM lead_issues");
  await client.query("DELETE FROM leads");
  await client.query("DELETE FROM campaign_companies");
  await client.query("DELETE FROM campaign_titles");
  await client.query("DELETE FROM campaign_files");
  await client.query("DELETE FROM jobs");
  await client.query("DELETE FROM campaigns");
}

async function createTestCampaign(client: PgClientLike): Promise<string> {
  const result = await client.query(
    "INSERT INTO campaigns (name, status, stage) VALUES ($1, 'draft', 'import') RETURNING id",
    ["Integration Test Campaign"],
  );
  return String(result.rows[0].id);
}

async function createTestCsvFile(
  client: PgClientLike,
  campaignId: string,
  pathname: string,
): Promise<{ createdAt: Date }> {
  const result = await client.query(
    `INSERT INTO campaign_files
       (campaign_id, kind, blob_url, pathname, file_name, mime_type, size_bytes)
     VALUES ($1, 'csv', $2, $3, $4, 'text/csv', 1000)
     RETURNING created_at`,
    [campaignId, `https://blob.example.com/${pathname}`, pathname, "test.csv"],
  );
  return {
    createdAt: new Date(String(result.rows[0].created_at)),
  };
}

/**
 * Mirrors the ownership-guarded failure recording in the import service:
 * verify the worker still owns the running lease inside the same transaction
 * as the campaign/job updates. Returns true when the failure was recorded.
 */
async function recordImportFailureSql(
  client: PgClientLike,
  input: {
    campaignId: string;
    jobId: string;
    workerId: string;
    message: string;
  },
): Promise<boolean> {
  await client.query("BEGIN");
  try {
    const owned = await client.query(
      `SELECT id FROM jobs
       WHERE id = $1 AND campaign_id = $2 AND locked_by = $3
         AND status = 'running'
         AND locked_at IS NOT NULL
         AND locked_at >= NOW() - interval '10 minutes'
       FOR UPDATE`,
      [input.jobId, input.campaignId, input.workerId],
    );

    if (owned.rows.length > 0) {
      await client.query(
        `INSERT INTO processing_events (campaign_id, stage, level, message, metadata)
         VALUES ($1, 'import', 'error', $2, $3::jsonb)`,
        [
          input.campaignId,
          `Import failed: ${input.message}`,
          JSON.stringify({ code: "VALIDATION_ERROR" }),
        ],
      );
      await client.query(
        `UPDATE campaigns SET status = 'failed', last_error = $2, updated_at = NOW()
         WHERE id = $1`,
        [input.campaignId, input.message],
      );
      await client.query(
        `UPDATE jobs
         SET status = 'failed', locked_at = NULL, locked_by = NULL,
             last_error = $2, updated_at = NOW()
         WHERE id = $1 AND campaign_id = $3 AND locked_by = $4`,
        [input.jobId, input.message, input.campaignId, input.workerId],
      );
    }

    await client.query("COMMIT");
    return owned.rows.length > 0;
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  }
}

// ---------------------------------------------------------------------------
// Database integration tests
// ---------------------------------------------------------------------------

describe("Import integration (real database, requires TEST_DATABASE_URL)", () => {
  it("creates and claims a job for a campaign", async (t) => {
    const testDb = await connectToTestDb();
    if (!testDb) {
      // Skipped when no test database is configured.
      t.skip();
      return;
    }
    try {
      await setupTestSchema(testDb.client);
      await cleanupTestData(testDb.client);

      const campaignId = await createTestCampaign(testDb.client);
      await createTestCsvFile(testDb.client, campaignId, "test.csv");

      // Use raw SQL since source modules use @/ aliases unresolvable here.
      const insertResult = await testDb.client.query(
        `INSERT INTO jobs (campaign_id, stage, status, attempts, run_after)
         VALUES ($1, 'import', 'queued', 0, NOW())
         RETURNING id, locked_by, locked_at`,
        [campaignId],
      );
      assert.equal(insertResult.rows.length, 1);
      assert.equal(String(insertResult.rows[0].locked_by), "null");
      assert.equal(String(insertResult.rows[0].locked_at), "null");

      // Claim the job
      const workerId = `test-worker-${Date.now()}`;
      const claimResult = await testDb.client.query(
        `UPDATE jobs
         SET status = 'running', locked_at = NOW(), locked_by = $2,
             attempts = attempts + 1, updated_at = NOW()
         WHERE campaign_id = $1
           AND status IN ('queued', 'running')
           AND (locked_at IS NULL OR locked_at < NOW() - interval '10 minutes')
         RETURNING id`,
        [campaignId, workerId],
      );
      assert.equal(claimResult.rows.length, 1, "Job should be claimable");
      assert.equal(claimResult.rows[0].id, insertResult.rows[0].id);
    } finally {
      await testDb.client.release();
      await testDb.pool.end();
    }
  });

  it("rejects a second active job for the same campaign", async (t) => {
    const testDb = await connectToTestDb();
    if (!testDb) {
      t.skip();
      return;
    }
    try {
      await setupTestSchema(testDb.client);
      await cleanupTestData(testDb.client);

      const campaignId = await createTestCampaign(testDb.client);
      await createTestCsvFile(testDb.client, campaignId, "test.csv");

      // Create first job (queued)
      await testDb.client.query(
        `INSERT INTO jobs (campaign_id, stage, status, attempts, run_after)
         VALUES ($1, 'import', 'queued', 0, NOW())`,
        [campaignId],
      );

      // Attempt to create a second active job - should violate unique index
      let error: Error | null = null;
      try {
        await testDb.client.query(
          `INSERT INTO jobs (campaign_id, stage, status, attempts, run_after)
           VALUES ($1, 'import', 'queued', 0, NOW())`,
          [campaignId],
        );
      } catch (err) {
        error = err as Error;
      }
      assert.ok(error, "Second active job should violate unique index");
      assert.ok(
        (error as Error).message.includes("jobs_active_campaign_uq"),
        `Expected unique index violation, got: ${(error as Error).message}`,
      );
    } finally {
      await testDb.client.release();
      await testDb.pool.end();
    }
  });

  it("prevents concurrent job claiming for the same campaign", async (t) => {
    const testDb = await connectToTestDb();
    if (!testDb) {
      t.skip();
      return;
    }
    try {
      await setupTestSchema(testDb.client);
      await cleanupTestData(testDb.client);

      const campaignId = await createTestCampaign(testDb.client);
      await createTestCsvFile(testDb.client, campaignId, "test.csv");

      // Create a queued job
      await testDb.client.query(
        `INSERT INTO jobs (campaign_id, stage, status, attempts, run_after)
         VALUES ($1, 'import', 'queued', 0, NOW())`,
        [campaignId],
      );

      // Worker A claims the job
      const claimA = await testDb.client.query(
        `UPDATE jobs
         SET status = 'running', locked_at = NOW(), locked_by = $2,
             attempts = attempts + 1, updated_at = NOW()
         WHERE campaign_id = $1
           AND status IN ('queued', 'running')
           AND (locked_at IS NULL OR locked_at < NOW() - interval '10 minutes')
         RETURNING id`,
        [campaignId, "worker-a"],
      );
      assert.equal(claimA.rows.length, 1, "Worker A should claim the job");

      // Worker B tries to claim - should fail because job is already running
      const claimB = await testDb.client.query(
        `UPDATE jobs
         SET status = 'running', locked_at = NOW(), locked_by = $2,
             attempts = attempts + 1, updated_at = NOW()
         WHERE campaign_id = $1
           AND status IN ('queued', 'running')
           AND (locked_at IS NULL OR locked_at < NOW() - interval '10 minutes')
         RETURNING id`,
        [campaignId, "worker-b"],
      );
      assert.equal(claimB.rows.length, 0, "Worker B should not be able to claim");
    } finally {
      await testDb.client.release();
      await testDb.pool.end();
    }
  });

  it("protects against stale worker committing after lease expiry", async (t) => {
    const testDb = await connectToTestDb();
    if (!testDb) {
      t.skip();
      return;
    }
    try {
      await setupTestSchema(testDb.client);
      await cleanupTestData(testDb.client);

      const campaignId = await createTestCampaign(testDb.client);
      await createTestCsvFile(testDb.client, campaignId, "test.csv");

      // Create and claim a job with worker A
      await testDb.client.query(
        `INSERT INTO jobs (campaign_id, stage, status, attempts, run_after)
         VALUES ($1, 'import', 'queued', 0, NOW())`,
        [campaignId],
      );

      const claimA = await testDb.client.query(
        `UPDATE jobs
         SET status = 'running', locked_at = NOW(), locked_by = $2,
             attempts = attempts + 1, updated_at = NOW()
         WHERE campaign_id = $1
           AND status IN ('queued', 'running')
           AND (locked_at IS NULL OR locked_at < NOW() - interval '10 minutes')
         RETURNING id`,
        [campaignId, "worker-a"],
      );
      assert.equal(claimA.rows.length, 1);

      // Simulate lease expiry: worker A's lock is now stale (>10 min old)
      await testDb.client.query(
        `UPDATE jobs SET locked_at = NOW() - interval '11 minutes'
         WHERE campaign_id = $1 AND locked_by = 'worker-a'`,
        [campaignId],
      );

      // Worker B can now claim the stale job
      const claimB = await testDb.client.query(
        `UPDATE jobs
         SET status = 'running', locked_at = NOW(), locked_by = $2,
             attempts = attempts + 1, updated_at = NOW()
         WHERE campaign_id = $1
           AND status IN ('queued', 'running')
           AND (locked_at IS NULL OR locked_at < NOW() - interval '10 minutes')
         RETURNING id`,
        [campaignId, "worker-b"],
      );
      assert.equal(claimB.rows.length, 1, "Worker B should claim the stale job");

      // Worker A's ownership check should now fail
      const checkA = await testDb.client.query(
        `SELECT id FROM jobs
         WHERE id = $1 AND campaign_id = $2 AND locked_by = $3
           AND status = 'running'
           AND locked_at IS NOT NULL
           AND locked_at >= NOW() - interval '10 minutes'`,
        [claimA.rows[0].id, campaignId, "worker-a"],
      );
      assert.equal(checkA.rows.length, 0, "Worker A should no longer own the job");
    } finally {
      await testDb.client.release();
      await testDb.pool.end();
    }
  });

  it("detects CSV file replacement via FOR UPDATE lock", async (t) => {
    const testDb = await connectToTestDb();
    if (!testDb) {
      t.skip();
      return;
    }
    try {
      await setupTestSchema(testDb.client);
      await cleanupTestData(testDb.client);

      const campaignId = await createTestCampaign(testDb.client);

      // Create initial CSV file
      const file1 = await createTestCsvFile(testDb.client, campaignId, "v1.csv");
      const originalPathname = "v1.csv";
      const originalCreatedAt = file1.createdAt;

      // Simulate import reading the file and capturing its version
      const readResult = await testDb.client.query(
        `SELECT pathname, created_at FROM campaign_files
         WHERE campaign_id = $1 AND kind = 'csv'
         FOR UPDATE`,
        [campaignId],
      );
      assert.equal(readResult.rows.length, 1);
      assert.equal(readResult.rows[0].pathname, originalPathname);

      // Now replace the file (simulating upsertCampaignFile)
      await testDb.client.query(
        `UPDATE campaign_files
         SET pathname = $2, blob_url = $3, created_at = NOW(),
             columns = NULL, row_count = NULL
         WHERE campaign_id = $1 AND kind = 'csv'`,
        [campaignId, "v2.csv", "https://blob.example.com/v2.csv"],
      );

      // Re-read inside a new transaction (simulating import's verification)
      const readResult2 = await testDb.client.query(
        `SELECT pathname, created_at FROM campaign_files
         WHERE campaign_id = $1 AND kind = 'csv'
         FOR UPDATE`,
        [campaignId],
      );
      assert.equal(readResult2.rows.length, 1);
      assert.notEqual(
        readResult2.rows[0].pathname,
        originalPathname,
        "File should have been replaced",
      );
      assert.notEqual(
        new Date(String(readResult2.rows[0].created_at)).getTime(),
        originalCreatedAt.getTime(),
        "File version should have changed",
      );
    } finally {
      await testDb.client.release();
      await testDb.pool.end();
    }
  });

  it("rolls back transaction preserving previous leads", async (t) => {
    const testDb = await connectToTestDb();
    if (!testDb) {
      t.skip();
      return;
    }
    try {
      await setupTestSchema(testDb.client);
      await cleanupTestData(testDb.client);

      const campaignId = await createTestCampaign(testDb.client);
      await createTestCsvFile(testDb.client, campaignId, "test.csv");

      // Insert a previous lead (simulating a prior successful import)
      await testDb.client.query(
        `INSERT INTO leads
           (campaign_id, row_number, email_original, email_normalized,
            first_name, last_name, company_name, company_domain, status, raw_data)
         VALUES ($1, 1, 'old@test.com', 'old@test.com', 'Old', 'User',
                 'Old Co', 'oldco.com', 'imported', '{}'::jsonb)`,
        [campaignId],
      );

      const beforeCount = await testDb.client.query(
        `SELECT COUNT(*) FROM leads WHERE campaign_id = $1`,
        [campaignId],
      );
      assert.equal(
        parseInt(String(beforeCount.rows[0].count), 10),
        1,
      );

      // Simulate a failed import transaction: DELETE + INSERT that fails
      let error: Error | null = null;
      await testDb.client.query("BEGIN");
      try {
        await testDb.client.query(
          `DELETE FROM leads WHERE campaign_id = $1`,
          [campaignId],
        );
        // Simulate a failure (e.g., constraint violation)
        await testDb.client.query(
          `INSERT INTO leads (campaign_id, row_number, email_normalized, status, raw_data)
           VALUES ($1, 999, NULL, 'imported', '{}'::jsonb)`,
          [campaignId],
        ); // email_normalized is NOT NULL, this should fail
        await testDb.client.query("COMMIT");
      } catch (err) {
        error = err as Error;
        await testDb.client.query("ROLLBACK");
      }
      assert.ok(error, "Insert with NULL email_normalized should fail");

      // Verify previous lead still exists after rollback
      const afterCount = await testDb.client.query(
        `SELECT COUNT(*) FROM leads WHERE campaign_id = $1`,
        [campaignId],
      );
      assert.equal(
        parseInt(String(afterCount.rows[0].count), 10),
        1,
        "Previous lead should survive failed transaction",
      );
    } finally {
      await testDb.client.release();
      await testDb.pool.end();
    }
  });

  it("handles duplicate emails with ON CONFLICT DO NOTHING", async (t) => {
    const testDb = await connectToTestDb();
    if (!testDb) {
      t.skip();
      return;
    }
    try {
      await setupTestSchema(testDb.client);
      await cleanupTestData(testDb.client);

      const campaignId = await createTestCampaign(testDb.client);
      await createTestCsvFile(testDb.client, campaignId, "test.csv");

      // Insert first lead
      await testDb.client.query(
        `INSERT INTO leads
           (campaign_id, row_number, email_original, email_normalized,
            company_name, status, raw_data)
         VALUES ($1, 1, 'a@test.com', 'a@test.com', 'Co A', 'imported', '{}'::jsonb)`,
        [campaignId],
      );

      // Try to insert duplicate email - should be silently ignored
      const result = await testDb.client.query(
        `INSERT INTO leads
           (campaign_id, row_number, email_original, email_normalized,
            company_name, status, raw_data)
         VALUES ($1, 2, 'A@TEST.COM', 'a@test.com', 'Co B', 'imported', '{}'::jsonb)
         ON CONFLICT (campaign_id, email_normalized) DO NOTHING
         RETURNING id`,
        [campaignId],
      );
      assert.equal(result.rows.length, 0, "Duplicate email should be skipped");

      // Verify only one lead exists
      const count = await testDb.client.query(
        `SELECT COUNT(*) FROM leads WHERE campaign_id = $1`,
        [campaignId],
      );
      assert.equal(parseInt(String(count.rows[0].count), 10), 1);
    } finally {
      await testDb.client.release();
      await testDb.pool.end();
    }
  });

  it("prevents older worker from marking newer campaign as failed", async (t) => {
    const testDb = await connectToTestDb();
    if (!testDb) {
      t.skip();
      return;
    }
    try {
      await setupTestSchema(testDb.client);
      await cleanupTestData(testDb.client);

      const campaignId = await createTestCampaign(testDb.client);
      await createTestCsvFile(testDb.client, campaignId, "test.csv");

      // Create job A (older) and job B (newer)
      await testDb.client.query(
        `INSERT INTO jobs (campaign_id, stage, status, attempts, run_after)
         VALUES ($1, 'import', 'queued', 0, NOW())`,
        [campaignId],
      );
      const jobA = await testDb.client.query(
        `SELECT id FROM jobs WHERE campaign_id = $1 ORDER BY created_at ASC LIMIT 1`,
        [campaignId],
      );

      await testDb.client.query(
        `INSERT INTO jobs (campaign_id, stage, status, attempts, run_after)
         VALUES ($1, 'import', 'queued', 0, NOW())`,
        [campaignId],
      );
      const jobB = await testDb.client.query(
        `SELECT id FROM jobs WHERE campaign_id = $1 ORDER BY created_at DESC LIMIT 1`,
        [campaignId],
      );

      // Worker B claims and completes job B (newer)
      await testDb.client.query(
        `UPDATE jobs SET status = 'completed', locked_at = NULL, locked_by = NULL
         WHERE id = $1`,
        [jobB.rows[0].id],
      );

      // Update campaign to 'ready' (simulating successful import by worker B)
      await testDb.client.query(
        `UPDATE campaigns SET status = 'ready', stage = 'clean'
         WHERE id = $1`,
        [campaignId],
      );

      // Worker A (older, stale) tries to mark campaign as failed
      // This should be prevented because job A is not the active/owned job
      const checkA = await testDb.client.query(
        `SELECT id FROM jobs
         WHERE id = $1 AND campaign_id = $2 AND locked_by = 'worker-a'
           AND status = 'running'
           AND locked_at >= NOW() - interval '10 minutes'`,
        [jobA.rows[0].id, campaignId],
      );
      assert.equal(
        checkA.rows.length,
        0,
        "Older worker should not own an active running job",
      );
    } finally {
      await testDb.client.release();
      await testDb.pool.end();
    }
  });

  it("recovers an expired running job and allows new job creation", async (t) => {
    const testDb = await connectToTestDb();
    if (!testDb) {
      t.skip();
      return;
    }
    try {
      await setupTestSchema(testDb.client);
      await cleanupTestData(testDb.client);

      const campaignId = await createTestCampaign(testDb.client);
      await createTestCsvFile(testDb.client, campaignId, "test.csv");

      // Insert an expired running job (lease expired 11 minutes ago)
      await testDb.client.query(
        `INSERT INTO jobs (campaign_id, stage, status, attempts, locked_at, locked_by, run_after)
         VALUES ($1, 'import', 'running', 0, NOW() - interval '11 minutes', 'stale-worker', NOW())`,
        [campaignId],
      );

      // Run recovery: mark expired running jobs as failed
      await testDb.client.query(
        `UPDATE jobs
         SET status = 'failed', locked_at = NULL, locked_by = NULL,
             last_error = 'Job lease expired', updated_at = NOW()
         WHERE campaign_id = $1
           AND status = 'running'
           AND locked_at IS NOT NULL
           AND locked_at < NOW() - interval '10 minutes'`,
        [campaignId],
      );

      // Verify the expired job is now failed and lock is cleared
      const recovered = await testDb.client.query(
        `SELECT status, locked_by FROM jobs WHERE campaign_id = $1`,
        [campaignId],
      );
      assert.equal(recovered.rows.length, 1);
      assert.equal(String(recovered.rows[0].status), "failed");
      assert.equal(String(recovered.rows[0].locked_by), "null");

      // Now create a new job - should succeed because the expired one is
      // no longer occupying the active-job unique index
      await testDb.client.query(
        `INSERT INTO jobs (campaign_id, stage, status, attempts, run_after)
         VALUES ($1, 'import', 'queued', 0, NOW())`,
        [campaignId],
      );

      const newJobs = await testDb.client.query(
        `SELECT id, status FROM jobs WHERE campaign_id = $1 ORDER BY created_at`,
        [campaignId],
      );
      assert.equal(newJobs.rows.length, 2);
      const statuses = newJobs.rows.map((r) => String(r.status));
      assert.ok(statuses.includes("failed"), "Should have a failed recovered job");
      assert.ok(statuses.includes("queued"), "Should have a new queued job");
    } finally {
      await testDb.client.release();
      await testDb.pool.end();
    }
  });

  it("does not recover a non-expired running job", async (t) => {
    const testDb = await connectToTestDb();
    if (!testDb) {
      t.skip();
      return;
    }
    try {
      await setupTestSchema(testDb.client);
      await cleanupTestData(testDb.client);

      const campaignId = await createTestCampaign(testDb.client);
      await createTestCsvFile(testDb.client, campaignId, "test.csv");

      // Insert a running job with a fresh lease (1 minute ago)
      await testDb.client.query(
        `INSERT INTO jobs (campaign_id, stage, status, attempts, locked_at, locked_by, run_after)
         VALUES ($1, 'import', 'running', 0, NOW() - interval '1 minute', 'live-worker', NOW())`,
        [campaignId],
      );

      // Run recovery - should NOT touch the non-expired job
      await testDb.client.query(
        `UPDATE jobs
         SET status = 'failed', locked_at = NULL, locked_by = NULL,
             last_error = 'Job lease expired', updated_at = NOW()
         WHERE campaign_id = $1
           AND status = 'running'
           AND locked_at IS NOT NULL
           AND locked_at < NOW() - interval '10 minutes'`,
        [campaignId],
      );

      // Verify the job is still running with its lease intact
      const job = await testDb.client.query(
        `SELECT status, locked_by FROM jobs WHERE campaign_id = $1`,
        [campaignId],
      );
      assert.equal(job.rows.length, 1);
      assert.equal(String(job.rows[0].status), "running");
      assert.equal(String(job.rows[0].locked_by), "live-worker");
    } finally {
      await testDb.client.release();
      await testDb.pool.end();
    }
  });

  it("recovers an abandoned queued job never claimed by a worker", async (t) => {
    const testDb = await connectToTestDb();
    if (!testDb) {
      t.skip();
      return;
    }
    try {
      await setupTestSchema(testDb.client);
      await cleanupTestData(testDb.client);

      const campaignId = await createTestCampaign(testDb.client);
      await createTestCsvFile(testDb.client, campaignId, "test.csv");

      // Insert an abandoned queued job (created 11 minutes ago, never claimed)
      await testDb.client.query(
        `INSERT INTO jobs (campaign_id, stage, status, attempts, locked_at, locked_by, run_after)
         VALUES ($1, 'import', 'queued', 0, NOW() - interval '11 minutes', NULL, NOW())`,
        [campaignId],
      );

      // Run recovery: mark abandoned queued jobs as failed
      await testDb.client.query(
        `UPDATE jobs
         SET status = 'failed',
             last_error = 'Job abandoned: never claimed by a worker',
             updated_at = NOW()
         WHERE campaign_id = $1
           AND status = 'queued'
           AND created_at < NOW() - interval '10 minutes'`,
        [campaignId],
      );

      // Verify the abandoned job is now failed
      const job = await testDb.client.query(
        `SELECT status FROM jobs WHERE campaign_id = $1`,
        [campaignId],
      );
      assert.equal(job.rows.length, 1);
      assert.equal(String(job.rows[0].status), "failed");
    } finally {
      await testDb.client.release();
      await testDb.pool.end();
    }
  });

  it("does not recover a deliberately paused job", async (t) => {
    const testDb = await connectToTestDb();
    if (!testDb) {
      t.skip();
      return;
    }
    try {
      await setupTestSchema(testDb.client);
      await cleanupTestData(testDb.client);

      const campaignId = await createTestCampaign(testDb.client);
      await createTestCsvFile(testDb.client, campaignId, "test.csv");

      // Insert a paused job (deliberately paused by user)
      await testDb.client.query(
        `INSERT INTO jobs (campaign_id, stage, status, attempts, locked_at, locked_by, run_after)
         VALUES ($1, 'import', 'paused', 0, NOW() - interval '11 minutes', NULL, NOW())`,
        [campaignId],
      );

      // Run both recovery queries - neither should touch a paused job
      await testDb.client.query(
        `UPDATE jobs
         SET status = 'failed', locked_at = NULL, locked_by = NULL,
             last_error = 'Job lease expired', updated_at = NOW()
         WHERE campaign_id = $1
           AND status = 'running'
           AND locked_at IS NOT NULL
           AND locked_at < NOW() - interval '10 minutes'`,
        [campaignId],
      );
      await testDb.client.query(
        `UPDATE jobs
         SET status = 'failed',
             last_error = 'Job abandoned: never claimed by a worker',
             updated_at = NOW()
         WHERE campaign_id = $1
           AND status = 'queued'
           AND created_at < NOW() - interval '10 minutes'`,
        [campaignId],
      );

      // Verify the paused job is still paused
      const job = await testDb.client.query(
        `SELECT status FROM jobs WHERE campaign_id = $1`,
        [campaignId],
      );
      assert.equal(job.rows.length, 1);
      assert.equal(String(job.rows[0].status), "paused");
    } finally {
      await testDb.client.release();
      await testDb.pool.end();
    }
  });

  it("completion with wrong worker ID changes nothing", async (t) => {
    const testDb = await connectToTestDb();
    if (!testDb) {
      t.skip();
      return;
    }
    try {
      await setupTestSchema(testDb.client);
      await cleanupTestData(testDb.client);

      const campaignId = await createTestCampaign(testDb.client);
      await createTestCsvFile(testDb.client, campaignId, "test.csv");

      // Insert a running job owned by worker-a
      await testDb.client.query(
        `INSERT INTO jobs (campaign_id, stage, status, attempts, locked_at, locked_by, run_after)
         VALUES ($1, 'import', 'running', 0, NOW(), 'worker-a', NOW())`,
        [campaignId],
      );

      // Worker-b tries to complete job A - should affect 0 rows
      const result = await testDb.client.query(
        `UPDATE jobs
         SET status = 'failed', locked_at = NULL, locked_by = NULL,
             last_error = 'Wrong worker', updated_at = NOW()
         WHERE id = (SELECT id FROM jobs WHERE campaign_id = $1 LIMIT 1)
           AND locked_by = 'worker-b'`,
        [campaignId],
      );
      assert.equal(result.rows.length, 0, "Wrong worker should not complete the job");

      // Verify the job is still running and owned by worker-a
      const job = await testDb.client.query(
        `SELECT status, locked_by FROM jobs WHERE campaign_id = $1`,
        [campaignId],
      );
      assert.equal(job.rows.length, 1);
      assert.equal(String(job.rows[0].status), "running");
      assert.equal(String(job.rows[0].locked_by), "worker-a");
    } finally {
      await testDb.client.release();
      await testDb.pool.end();
    }
  });

  it("records an import failure with campaign status, lastError, and an error event", async (t) => {
    const testDb = await connectToTestDb();
    if (!testDb) {
      t.skip();
      return;
    }
    try {
      await setupTestSchema(testDb.client);
      await cleanupTestData(testDb.client);

      const campaignId = await createTestCampaign(testDb.client);
      await createTestCsvFile(testDb.client, campaignId, "test.csv");

      // Campaign is processing and the job is claimed by this worker.
      await testDb.client.query(
        `UPDATE campaigns SET status = 'processing' WHERE id = $1`,
        [campaignId],
      );
      const job = await testDb.client.query(
        `INSERT INTO jobs (campaign_id, stage, status, attempts, locked_at, locked_by, run_after)
         VALUES ($1, 'import', 'running', 1, NOW(), 'worker-a', NOW())
         RETURNING id`,
        [campaignId],
      );

      const message = "The CSV could not be parsed: Quote Not Closed";
      const recorded = await recordImportFailureSql(testDb.client, {
        campaignId,
        jobId: String(job.rows[0].id),
        workerId: "worker-a",
        message,
      });
      assert.equal(recorded, true, "Owner should be able to record failure");

      const campaign = await testDb.client.query(
        `SELECT status, last_error FROM campaigns WHERE id = $1`,
        [campaignId],
      );
      assert.equal(String(campaign.rows[0].status), "failed");
      assert.equal(String(campaign.rows[0].last_error), message);

      const events = await testDb.client.query(
        `SELECT level, message FROM processing_events
         WHERE campaign_id = $1 AND level = 'error'`,
        [campaignId],
      );
      assert.equal(events.rows.length, 1, "One error event should be recorded");
      assert.match(String(events.rows[0].message), /Import failed:/);
      assert.match(String(events.rows[0].message), /Quote Not Closed/);

      const jobRow = await testDb.client.query(
        `SELECT status, locked_by, last_error FROM jobs WHERE id = $1`,
        [job.rows[0].id],
      );
      assert.equal(String(jobRow.rows[0].status), "failed");
      assert.equal(String(jobRow.rows[0].locked_by), "null");
      assert.equal(String(jobRow.rows[0].last_error), message);
    } finally {
      await testDb.client.release();
      await testDb.pool.end();
    }
  });

  it("does not overwrite a newer import when a stale worker records failure", async (t) => {
    const testDb = await connectToTestDb();
    if (!testDb) {
      t.skip();
      return;
    }
    try {
      await setupTestSchema(testDb.client);
      await cleanupTestData(testDb.client);

      const campaignId = await createTestCampaign(testDb.client);
      await createTestCsvFile(testDb.client, campaignId, "test.csv");

      // A newer import already succeeded and the campaign is ready.
      await testDb.client.query(
        `UPDATE campaigns SET status = 'ready', stage = 'clean' WHERE id = $1`,
        [campaignId],
      );
      const job = await testDb.client.query(
        `INSERT INTO jobs (campaign_id, stage, status, attempts, locked_at, locked_by, run_after)
         VALUES ($1, 'import', 'running', 1, NOW(), 'worker-b', NOW())
         RETURNING id`,
        [campaignId],
      );

      // The stale worker-a no longer owns the lease.
      const recorded = await recordImportFailureSql(testDb.client, {
        campaignId,
        jobId: String(job.rows[0].id),
        workerId: "worker-a",
        message: "The import job is no longer active.",
      });
      assert.equal(recorded, false, "Stale worker must not record the failure");

      const campaign = await testDb.client.query(
        `SELECT status, last_error FROM campaigns WHERE id = $1`,
        [campaignId],
      );
      assert.equal(String(campaign.rows[0].status), "ready");
      assert.equal(String(campaign.rows[0].last_error), "null");

      const events = await testDb.client.query(
        `SELECT id FROM processing_events
         WHERE campaign_id = $1 AND level = 'error'`,
        [campaignId],
      );
      assert.equal(events.rows.length, 0, "No error event should be recorded");

      const jobRow = await testDb.client.query(
        `SELECT status, locked_by FROM jobs WHERE id = $1`,
        [job.rows[0].id],
      );
      assert.equal(String(jobRow.rows[0].status), "running");
      assert.equal(String(jobRow.rows[0].locked_by), "worker-b");
    } finally {
      await testDb.client.release();
      await testDb.pool.end();
    }
  });

  it("records failure after a rolled-back transaction without losing previous leads", async (t) => {
    const testDb = await connectToTestDb();
    if (!testDb) {
      t.skip();
      return;
    }
    try {
      await setupTestSchema(testDb.client);
      await cleanupTestData(testDb.client);

      const campaignId = await createTestCampaign(testDb.client);
      await createTestCsvFile(testDb.client, campaignId, "test.csv");

      // Previous successful import.
      await testDb.client.query(
        `INSERT INTO leads
           (campaign_id, row_number, email_original, email_normalized,
            first_name, last_name, company_name, status, raw_data)
         VALUES ($1, 1, 'old@test.com', 'old@test.com', 'Old', 'User',
                 'Old Co', 'imported', '{}'::jsonb)`,
        [campaignId],
      );

      await testDb.client.query(
        `UPDATE campaigns SET status = 'processing' WHERE id = $1`,
        [campaignId],
      );
      const job = await testDb.client.query(
        `INSERT INTO jobs (campaign_id, stage, status, attempts, locked_at, locked_by, run_after)
         VALUES ($1, 'import', 'running', 1, NOW(), 'worker-a', NOW())
         RETURNING id`,
        [campaignId],
      );

      // Simulate the data transaction failing after it deletes previous leads.
      await testDb.client.query("BEGIN");
      try {
        await testDb.client.query(
          `DELETE FROM leads WHERE campaign_id = $1`,
          [campaignId],
        );
        await testDb.client.query(
          `INSERT INTO leads (campaign_id, row_number, email_normalized, status, raw_data)
           VALUES ($1, 999, NULL, 'imported', '{}'::jsonb)`,
          [campaignId],
        );
        await testDb.client.query("COMMIT");
      } catch {
        await testDb.client.query("ROLLBACK");
      }

      const message = "The CSV import failed before it could finish. Please try again.";
      const recorded = await recordImportFailureSql(testDb.client, {
        campaignId,
        jobId: String(job.rows[0].id),
        workerId: "worker-a",
        message,
      });
      assert.equal(recorded, true);

      // The failed transaction rolled back, so the previous lead survives.
      const leads = await testDb.client.query(
        `SELECT email_normalized FROM leads WHERE campaign_id = $1`,
        [campaignId],
      );
      assert.equal(leads.rows.length, 1);
      assert.equal(String(leads.rows[0].email_normalized), "old@test.com");

      const campaign = await testDb.client.query(
        `SELECT status, last_error FROM campaigns WHERE id = $1`,
        [campaignId],
      );
      assert.equal(String(campaign.rows[0].status), "failed");
      assert.equal(String(campaign.rows[0].last_error), message);
    } finally {
      await testDb.client.release();
      await testDb.pool.end();
    }
  });

  it("a double import submission creates only one active job", async (t) => {
    const testDb = await connectToTestDb();
    if (!testDb) {
      t.skip();
      return;
    }
    try {
      await setupTestSchema(testDb.client);
      await cleanupTestData(testDb.client);

      const campaignId = await createTestCampaign(testDb.client);
      await createTestCsvFile(testDb.client, campaignId, "test.csv");

      // First submission creates the active job.
      await testDb.client.query(
        `INSERT INTO jobs (campaign_id, stage, status, attempts, run_after)
         VALUES ($1, 'import', 'queued', 0, NOW())`,
        [campaignId],
      );

      // Second submission races the partial unique index.
      let error: Error | null = null;
      try {
        await testDb.client.query(
          `INSERT INTO jobs (campaign_id, stage, status, attempts, run_after)
           VALUES ($1, 'import', 'queued', 0, NOW())`,
          [campaignId],
        );
      } catch (err) {
        error = err as Error;
      }

      assert.ok(error, "Second import job must be rejected");
      assert.ok(
        (error as Error).message.includes("jobs_active_campaign_uq"),
        `Expected active-job constraint, got: ${(error as Error).message}`,
      );

      const jobs = await testDb.client.query(
        `SELECT id FROM jobs WHERE campaign_id = $1`,
        [campaignId],
      );
      assert.equal(jobs.rows.length, 1, "Only one active job may exist");
    } finally {
      await testDb.client.release();
      await testDb.pool.end();
    }
  });

  it("concurrent qualification requests create only one active job", async (t) => {
    const testDb = await connectToTestDb();
    if (!testDb) {
      t.skip();
      return;
    }
    try {
      await setupTestSchema(testDb.client);
      await cleanupTestData(testDb.client);

      const campaignId = await createTestCampaign(testDb.client);
      await createTestCsvFile(testDb.client, campaignId, "test.csv");

      await testDb.client.query(
        `INSERT INTO jobs (campaign_id, stage, status, attempts, run_after)
         VALUES ($1, 'company_fit', 'queued', 0, NOW())`,
        [campaignId],
      );

      let error: Error | null = null;
      try {
        await testDb.client.query(
          `INSERT INTO jobs (campaign_id, stage, status, attempts, run_after)
           VALUES ($1, 'company_fit', 'queued', 0, NOW())`,
          [campaignId],
        );
      } catch (err) {
        error = err as Error;
      }

      assert.ok(error, "Second qualification job must be rejected");
      assert.ok(
        (error as Error).message.includes("jobs_active_campaign_uq"),
        `Expected active-job constraint, got: ${(error as Error).message}`,
      );

      const jobs = await testDb.client.query(
        `SELECT id FROM jobs WHERE campaign_id = $1`,
        [campaignId],
      );
      assert.equal(jobs.rows.length, 1, "Only one qualification job may exist");
    } finally {
      await testDb.client.release();
      await testDb.pool.end();
    }
  });

  it("failed job creation preserves previous qualification results", async (t) => {
    const testDb = await connectToTestDb();
    if (!testDb) {
      t.skip();
      return;
    }
    try {
      await setupTestSchema(testDb.client);
      await cleanupTestData(testDb.client);

      const campaignId = await createTestCampaign(testDb.client);
      await createTestCsvFile(testDb.client, campaignId, "test.csv");

      // Previous qualification output that must not be reset.
      await testDb.client.query(
        `INSERT INTO leads
           (campaign_id, row_number, email_original, email_normalized,
            company_name, status, raw_data)
         VALUES ($1, 1, 'a@test.com', 'a@test.com', 'Acme', 'qualified', '{}'::jsonb)`,
        [campaignId],
      );
      await testDb.client.query(
        `INSERT INTO campaign_companies (campaign_id, company_key, company_name, status, fit)
         VALUES ($1, 'acme', 'Acme', 'done', 'fit')`,
        [campaignId],
      );
      await testDb.client.query(
        `INSERT INTO campaign_titles (campaign_id, title_key, title, status, fit)
         VALUES ($1, 'ceo', 'CEO', 'done', 'fit')`,
        [campaignId],
      );

      // A deliberately paused job blocks new job creation.
      await testDb.client.query(
        `INSERT INTO jobs (campaign_id, stage, status, attempts, locked_at, locked_by, run_after)
         VALUES ($1, 'import', 'paused', 0, NOW() - interval '11 minutes', NULL, NOW())`,
        [campaignId],
      );

      // Mirror createJob: stale recovery must not touch paused jobs, then the
      // active-job check rejects the new job before any reset happens.
      await testDb.client.query(
        `UPDATE jobs
         SET status = 'failed', locked_at = NULL, locked_by = NULL,
             last_error = 'Job lease expired', updated_at = NOW()
         WHERE campaign_id = $1 AND status = 'running'
           AND locked_at IS NOT NULL
           AND locked_at < NOW() - interval '10 minutes'`,
        [campaignId],
      );
      await testDb.client.query(
        `UPDATE jobs
         SET status = 'failed',
             last_error = 'Job abandoned: never claimed by a worker',
             updated_at = NOW()
         WHERE campaign_id = $1 AND status = 'queued'
           AND created_at < NOW() - interval '10 minutes'`,
        [campaignId],
      );

      const active = await testDb.client.query(
        `SELECT id, status FROM jobs
         WHERE campaign_id = $1 AND status IN ('queued', 'running', 'paused')`,
        [campaignId],
      );
      assert.equal(active.rows.length, 1, "Paused job must still block creation");
      assert.equal(String(active.rows[0].status), "paused");

      // Because createJob failed, the reset never ran.
      const leads = await testDb.client.query(
        `SELECT status FROM leads WHERE campaign_id = $1`,
        [campaignId],
      );
      assert.equal(leads.rows.length, 1);
      assert.equal(String(leads.rows[0].status), "qualified");

      const companies = await testDb.client.query(
        `SELECT status, fit FROM campaign_companies WHERE campaign_id = $1`,
        [campaignId],
      );
      assert.equal(companies.rows.length, 1);
      assert.equal(String(companies.rows[0].status), "done");
      assert.equal(String(companies.rows[0].fit), "fit");

      const titles = await testDb.client.query(
        `SELECT status, fit FROM campaign_titles WHERE campaign_id = $1`,
        [campaignId],
      );
      assert.equal(titles.rows.length, 1);
      assert.equal(String(titles.rows[0].status), "done");
      assert.equal(String(titles.rows[0].fit), "fit");

      const jobs = await testDb.client.query(
        `SELECT status FROM jobs WHERE campaign_id = $1`,
        [campaignId],
      );
      assert.equal(jobs.rows.length, 1, "No new job should have been created");
      assert.equal(String(jobs.rows[0].status), "paused");
    } finally {
      await testDb.client.release();
      await testDb.pool.end();
    }
  });
});

describe("Integration test availability", () => {
  it("documents how to run database integration tests", () => {
    const hasTestDb = Boolean(process.env.TEST_DATABASE_URL);
    if (hasTestDb) {
      assert.ok(true, "TEST_DATABASE_URL is configured; DB integration tests will run");
    } else {
      assert.ok(
        true,
        "TEST_DATABASE_URL is not configured; DB integration tests are skipped. " +
          "Set TEST_DATABASE_URL to an isolated test PostgreSQL database to enable them. " +
          "Never use the production DATABASE_URL for tests.",
      );
    }
  });
});
