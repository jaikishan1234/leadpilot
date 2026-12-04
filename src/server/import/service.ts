/**
 * CSV import service for LeadPilot Phase 3B.
 *
 * Orchestrates the full import pipeline with job-based concurrency protection
 * and CSV replacement race prevention:
 *
 *   1. Verify the campaign exists
 *   2. Verify the import job is still active and owned by this worker, then
 *      mark the campaign `processing`
 *   3. Retrieve the uploaded CSV and capture its version
 *   4. Read and decode the CSV from storage
 *   5. Parse with csv-parse (parseCsv)
 *   6. Normalize headers/values (normalizeLeads)
 *   7. Write everything in a single transaction:
 *      - Verify job ownership and file version inside the transaction
 *      - Delete previous leads and issues (replacement safety)
 *      - Insert accepted leads and issues in batches
 *      - Recalculate authoritative counters from actual database results
 *      - Update campaign status, stage, and counters
 *      - Save CSV headers and row count to campaign_files
 *      - Record completion event
 *      - Complete the job while its row lock is still held
 *   8. On failure, verify ownership and record the failure atomically
 *
 * All database writes happen in a single transaction. The module is
 * server-only and independent of the upload routes.
 */

import "server-only";

import { eq, sql } from "drizzle-orm";

import { getDb } from "@/server/db/client";
import {
  campaignFiles,
  campaigns,
  leadIssues,
  leads,
  processingEvents,
} from "@/server/db/schema";
import { getCampaignById } from "@/server/db/queries/campaigns";
import { lockJob } from "@/server/db/queries/jobs";
import { parseCsv } from "@/lib/import/csv";
import {
  importFailureMessage,
  STORAGE_READ_FAILURE,
} from "@/lib/import/failure";
import { normalizeLeads } from "@/lib/import/normalize";
import { readStoredFile } from "@/server/storage";
import { AppError, isAppError } from "@/server/errors";
import {
  ImportIssue,
  mapIssueToInsert,
  mapLeadToInsert,
  mapParseErrorToImportIssue,
} from "./mapping.ts";

const IMPORT_BATCH_SIZE = 500;

export { IMPORT_BATCH_SIZE };

/**
 * Context for an import job: the database job id and a unique worker id used
 * for lease ownership verification.
 */
export interface ImportJobContext {
  jobId: string;
  workerId: string;
}

/**
 * Result of importing a CSV for a campaign.
 */
export interface ImportCsvResult {
  campaignId: string;
  totalRows: number;
  acceptedLeads: number;
  blankEmails: number;
  malformedEmails: number;
  duplicateEmails: number;
  parseErrors: number;
}

/**
 * Sets the campaign to `processing` only while this worker still owns the
 * claimed job. This is a separate committed update so the UI can see the
 * running state before the longer read/parse/transaction work begins.
 */
async function markImportProcessing(
  campaignId: string,
  jobContext: ImportJobContext,
): Promise<void> {
  const db = getDb();

  await db.transaction(async (tx) => {
    const owned = await lockJob(tx, {
      jobId: jobContext.jobId,
      campaignId,
      workerId: jobContext.workerId,
    });

    if (!owned) {
      throw new AppError(
        "CONFLICT",
        "This import is no longer active. Start the import again.",
      );
    }

    await tx
      .update(campaigns)
      .set({
        status: "processing",
        lastError: null,
        updatedAt: new Date(),
      })
      .where(eq(campaigns.id, campaignId));
  });
}

function importFailureCopy(error: unknown): string {
  return isAppError(error)
    ? importFailureMessage(error.message)
    : importFailureMessage(null);
}

/**
 * Records an import failure atomically, but only if this worker still owns the
 * job. Verifying ownership inside the same transaction as the campaign update
 * and job completion prevents a stale worker from overwriting a newer import.
 *
 * This must run before any job completion. It intentionally does not call
 * `completeJob` first: that clears `locked_by`, which would make ownership
 * impossible to verify.
 */
async function recordImportFailure(
  campaignId: string,
  jobContext: ImportJobContext,
  error: unknown,
): Promise<void> {
  const db = getDb();
  const message = importFailureCopy(error);

  try {
    await db.transaction(async (tx) => {
      const owned = await lockJob(tx, {
        jobId: jobContext.jobId,
        campaignId,
        workerId: jobContext.workerId,
      });

      if (!owned) return;

      await tx.insert(processingEvents).values({
        campaignId,
        stage: "import",
        level: "error",
        message: `Import failed: ${message}`,
        metadata: {
          code: isAppError(error) ? error.code : "INTERNAL_ERROR",
        },
      });

      await tx
        .update(campaigns)
        .set({
          status: "failed",
          lastError: message,
          updatedAt: new Date(),
        })
        .where(eq(campaigns.id, campaignId));

      // Complete the job in the same transaction while its row lock is held.
      await tx.execute(sql`
        UPDATE jobs
        SET status = 'failed',
            locked_at = NULL,
            locked_by = NULL,
            last_error = ${message},
            updated_at = NOW()
        WHERE id = ${jobContext.jobId}
          AND campaign_id = ${campaignId}
          AND locked_by = ${jobContext.workerId}
      `);
    });
  } catch (recordError) {
    // Failure recording is secondary to the original import error.
    console.error(
      `Failed to record import failure for campaign ${campaignId}:`,
      recordError instanceof Error ? recordError.message : "Unknown error",
    );
  }
}

/**
 * Import the campaign's CSV file into the database.
 *
 * Concurrency protection: requires a job context (jobId + workerId). The job
 * must have been created via `createJob` and claimed via `claimJob` before
 * calling this function. Ownership is re-verified inside every transaction,
 * preventing stale workers from committing.
 *
 * Lifecycle: the campaign is marked `processing` only after ownership is
 * confirmed, transitions to `ready` inside the successful data transaction,
 * and transitions to `failed` with a user-safe `lastError` if any step throws.
 *
 * CSV replacement safety: captures the `campaign_files.createdAt` timestamp
 * before parsing. Inside the transaction, re-reads the file record and verifies
 * the timestamp hasn't changed (meaning the file wasn't replaced). If the file
 * was replaced, the import aborts and previous data is preserved.
 */
export async function importCsvForCampaign(
  campaignId: string,
  jobContext: ImportJobContext,
): Promise<ImportCsvResult> {
  const db = getDb();

  try {
    // 1. Verify the campaign exists.
    const campaign = await getCampaignById(campaignId);
    if (!campaign) {
      throw new AppError("CAMPAIGN_NOT_FOUND", "Campaign not found.");
    }

    // 2. Confirm ownership and expose a running status before the long work.
    await markImportProcessing(campaignId, jobContext);

    // 3. Retrieve the attached CSV file and capture its creation timestamp for
    //    replacement race detection.
    const csvFiles = await db
      .select()
      .from(campaignFiles)
      .where(eq(campaignFiles.campaignId, campaignId));

    const csv = csvFiles.find((file) => file.kind === "csv");
    if (!csv) {
      throw new AppError(
        "FILE_NOT_FOUND",
        "No CSV file is attached to this campaign.",
      );
    }

    const csvCreatedAt = csv.createdAt;

    // 4. Read the CSV content from storage.
    let csvText: string;
    try {
      csvText = await readStoredFile(csv.pathname);
    } catch {
      throw new AppError("FILE_NOT_FOUND", STORAGE_READ_FAILURE);
    }

    // 5. Parse the CSV.
    const parsed = parseCsv(csvText);

    // File-level parse errors fail the whole import.
    const fileLevelErrors = parsed.errors.filter((e) => e.rowNumber === null);
    if (fileLevelErrors.length > 0) {
      const first = fileLevelErrors[0];
      throw new AppError(
        "VALIDATION_ERROR",
        `The CSV could not be parsed: ${first.message}`,
      );
    }

    // 6. Normalize leads.
    const normalized = normalizeLeads(
      parsed.rows.map((r) => r.data),
      parsed.headers,
      parsed.rows.map((r) => r.rowNumber),
    );

    // Row-level parse errors become lead_issues.
    const parseErrorIssues = parsed.errors.map((error) =>
      mapParseErrorToImportIssue(error),
    );

    // All issues (normalization + parse errors).
    const allIssues: ImportIssue[] = [
      ...normalized.issues.map((i) => ({
        rowNumber: i.rowNumber,
        reason: i.reason,
        email: i.email,
        message: i.message,
      })),
      ...parseErrorIssues,
    ];

    // Accepted leads: those with no issues.
    const acceptedLeads = normalized.leads.filter(
      (lead) => lead.issues.length === 0,
    );

    // 7. Write everything in a single transaction.
    return await db.transaction(async (tx) => {
      // 7a. Lock the job row and verify ownership. Holding the row lock
      //     prevents another worker from claiming or invalidating this job
      //     until the import transaction commits or rolls back.
      const currentJob = await lockJob(tx, {
        jobId: jobContext.jobId,
        campaignId,
        workerId: jobContext.workerId,
      });
      if (!currentJob) {
        throw new AppError(
          "CONFLICT",
          "The import job is no longer active or has been claimed by another worker. Please retry the import.",
        );
      }

      // 7b. Lock the campaign_files CSV row to prevent a replacement race.
      //     SELECT ... FOR UPDATE blocks concurrent upsertCampaignFile()
      //     transactions until this import commits.
      const result = await tx.execute(sql`
        SELECT * FROM ${campaignFiles}
        WHERE campaign_id = ${campaignId}
          AND kind = 'csv'
        FOR UPDATE
      `);

      const csvFile =
        (result.rows[0] as
          | { id: string; created_at: string; pathname: string }
          | undefined) ?? null;
      if (!csvFile) {
        throw new AppError(
          "FILE_NOT_FOUND",
          "No CSV file is attached to this campaign.",
        );
      }

      // Verify the file version matches what we captured before parsing.
      // Compare by immutable identifier (pathname + created_at) rather than
      // timestamp alone, since timestamps can collide on rapid re-uploads.
      //
      // Note: csvFile.created_at comes from a raw SQL query (postgres.js via
      // @neondatabase/serverless), which returns timestamp with time zone as
      // an ISO string, not a JavaScript Date. csvCreatedAt comes from Drizzle
      // ORM, which deserializes it into a Date. Convert both to epoch ms for
      // a safe comparison.
      const csvFileCreatedAt = new Date(csvFile.created_at).getTime();
      if (
        csvFile.pathname !== csv.pathname ||
        csvFileCreatedAt !== csvCreatedAt.getTime()
      ) {
        throw new AppError(
          "VALIDATION_ERROR",
          "The CSV file was replaced after the import started. Previous leads are preserved. Please retry the import.",
        );
      }

      // 7c. Replacement safety: clear existing leads and issues in the same
      //     transaction as the new inserts. A re-uploaded CSV never leaves
      //     stale data mixed with the new import.
      await tx.execute(
        sql`DELETE FROM leads WHERE campaign_id = ${campaignId}`,
      );
      await tx.execute(
        sql`DELETE FROM lead_issues WHERE campaign_id = ${campaignId}`,
      );
      // A new CSV invalidates every derived AI entity and result for this
      // campaign. The cross-campaign ai_cache is keyed by input hash, so it is
      // safe to keep.
      await tx.execute(
        sql`DELETE FROM campaign_companies WHERE campaign_id = ${campaignId}`,
      );
      await tx.execute(
        sql`DELETE FROM campaign_titles WHERE campaign_id = ${campaignId}`,
      );

      // 7d. Insert accepted leads in batches.
      const leadInserts = acceptedLeads.map((lead) =>
        mapLeadToInsert(
          campaignId,
          lead,
          lead.rowNumber,
        ) as typeof leads.$inferInsert,
      );

      for (
        let offset = 0;
        offset < leadInserts.length;
        offset += IMPORT_BATCH_SIZE
      ) {
        const batch = leadInserts.slice(offset, offset + IMPORT_BATCH_SIZE);
        await tx
          .insert(leads)
          .values(batch)
          .onConflictDoNothing({
            target: [leads.campaignId, leads.emailNormalized],
          })
          .returning({ id: leads.id });
      }

      // 7e. Insert issues in batches.
      const issueInserts = allIssues.map((issue) =>
        mapIssueToInsert(campaignId, issue) as typeof leadIssues.$inferInsert,
      );
      for (
        let offset = 0;
        offset < issueInserts.length;
        offset += IMPORT_BATCH_SIZE
      ) {
        const batch = issueInserts.slice(offset, offset + IMPORT_BATCH_SIZE);
        await tx
          .insert(leadIssues)
          .values(batch)
          .onConflictDoNothing({
            target: [
              leadIssues.campaignId,
              leadIssues.rowNumber,
              leadIssues.reason,
            ],
          })
          .returning({ id: leadIssues.id });
      }

      // 7f. Recalculate authoritative counters from actual database results,
      //     not from in-memory stats (which may overcount if ON CONFLICT
      //     skipped rows).
      const [leadCountRow] = await tx
        .select({ count: sql<number>`count(*)` })
        .from(leads)
        .where(eq(leads.campaignId, campaignId));
      const actualLeadCount = Number(leadCountRow?.count ?? 0);

      const issueRows = await tx
        .select({ reason: leadIssues.reason, count: sql<number>`count(*)` })
        .from(leadIssues)
        .where(eq(leadIssues.campaignId, campaignId))
        .groupBy(leadIssues.reason);
      const issueCounts: Record<string, number> = {};
      for (const row of issueRows) {
        issueCounts[row.reason ?? "unknown"] = Number(row.count);
      }

      // 7g. Update campaign counters from authoritative DB results.
      await tx
        .update(campaigns)
        .set({
          totalImported: normalized.stats.totalRows,
          parseErrors: issueCounts["parse_error"] ?? 0,
          blankEmails: issueCounts["blank_email"] ?? 0,
          malformedEmails: issueCounts["malformed_email"] ?? 0,
          duplicateEmails: issueCounts["duplicate_email"] ?? 0,
          afterCleaning: actualLeadCount,
          companiesScored: 0,
          companyFit: 0,
          companyNoFit: 0,
          titlesScored: 0,
          titleFit: 0,
          titleNoFit: 0,
          personalEmailDropped: 0,
          domainMismatchDropped: 0,
          aiErrors: 0,
          finalQualified: 0,
          lastError: null,
          completedAt: null,
          status: "ready",
          stage: "clean",
          updatedAt: new Date(),
        })
        .where(eq(campaigns.id, campaignId));

      // 7h. Save CSV headers and row count to campaign_files.
      await tx
        .update(campaignFiles)
        .set({
          columns: parsed.headers,
          rowCount: parsed.rows.length,
        })
        .where(eq(campaignFiles.campaignId, campaignId));

      // 7i. Record completion event inside the transaction.
      await tx.insert(processingEvents).values({
        campaignId,
        stage: "import",
        level: "info",
        message: "CSV import completed",
        metadata: {
          totalRows: normalized.stats.totalRows,
          acceptedLeads: actualLeadCount,
          blankEmails: issueCounts["blank_email"] ?? 0,
          malformedEmails: issueCounts["malformed_email"] ?? 0,
          duplicateEmails: issueCounts["duplicate_email"] ?? 0,
          parseErrors: issueCounts["parse_error"] ?? 0,
        },
      });

      // 7j. Complete the job in the same transaction that wrote the data.
      //     The row lock from `lockJob` is still held, so this cannot race a
      //     newer import.
      await tx.execute(sql`
        UPDATE jobs
        SET status = 'completed',
            locked_at = NULL,
            locked_by = NULL,
            last_error = NULL,
            updated_at = NOW()
        WHERE id = ${jobContext.jobId}
          AND campaign_id = ${campaignId}
          AND locked_by = ${jobContext.workerId}
      `);

      return {
        campaignId,
        totalRows: normalized.stats.totalRows,
        acceptedLeads: actualLeadCount,
        blankEmails: issueCounts["blank_email"] ?? 0,
        malformedEmails: issueCounts["malformed_email"] ?? 0,
        duplicateEmails: issueCounts["duplicate_email"] ?? 0,
        parseErrors: issueCounts["parse_error"] ?? 0,
      };
    });
  } catch (error) {
    console.error(
      `CSV import failed for campaign ${campaignId}:`,
      error instanceof Error ? error.message : "Unknown error",
    );
    await recordImportFailure(campaignId, jobContext, error);
    throw error;
  }
}
