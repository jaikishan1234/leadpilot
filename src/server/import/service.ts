/**
 * CSV import service for LeadPilot Phase 3B.
 *
 * Orchestrates the full import pipeline with job-based concurrency protection
 * and CSV replacement race prevention:
 *
 *   1. Retrieve the uploaded CSV for a campaign
 *   2. Verify the import job is still active and owned by this worker
 *   3. Verify the CSV file has not been replaced since import started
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
 *   8. Complete the job (completed or failed)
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
import {
  completeJob,
  lockJob,
} from "@/server/db/queries/jobs";
import { parseCsv } from "@/lib/import/csv";
import { normalizeLeads } from "@/lib/import/normalize";
import { readStoredFile } from "@/server/storage";
import { AppError } from "@/server/errors";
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
 * Import the campaign's CSV file into the database.
 *
 * Concurrency protection: requires a job context (jobId + workerId). The job
 * must have been created via `createJob` and claimed via `claimJob` before
 * calling this function. Inside the transaction, we verify the job is still
 * running and owned by this worker, preventing stale workers from committing.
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

  // 1. Verify the campaign exists.
  const campaign = await getCampaignById(campaignId);
  if (!campaign) {
    throw new AppError("CAMPAIGN_NOT_FOUND", "Campaign not found.");
  }

  // 2. Retrieve the attached CSV file and capture its creation timestamp for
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

  // 3. Read the CSV content from storage.
  let csvText: string;
  try {
    csvText = await readStoredFile(csv.pathname);
  } catch (error) {
    await completeJob({
      jobId: jobContext.jobId,
      status: "failed",
      lastError: "Failed to read CSV from storage.",
      workerId: jobContext.workerId,
    });
    throw error;
  }

  // 4. Parse the CSV.
  const parsed = parseCsv(csvText);

  // File-level parse errors fail the whole import.
  const fileLevelErrors = parsed.errors.filter((e) => e.rowNumber === null);
  if (fileLevelErrors.length > 0) {
    const first = fileLevelErrors[0];
    await completeJob({
      jobId: jobContext.jobId,
      status: "failed",
      lastError: `CSV parse error: ${first.message}`,
      workerId: jobContext.workerId,
    });
    throw new AppError("VALIDATION_ERROR", first.message);
  }

  // 5. Normalize leads.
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
  const acceptedLeads = normalized.leads.filter((lead) => lead.issues.length === 0);

  // 6. Write everything in a single transaction.
  let result: ImportCsvResult;

  try {
    result = await db.transaction(async (tx) => {
      // 6a. Lock the job row and verify ownership. Holding the row lock
      //     prevents another worker from claiming or invalidating this job
      //     until the import transaction commits or rolls back.
      const currentJob = await lockJob(tx, {
        jobId: jobContext.jobId,
        campaignId,
        workerId: jobContext.workerId,
      });
      if (!currentJob) {
        throw new AppError(
          "INTERNAL_ERROR",
          "The import job is no longer active or has been claimed by another worker. Please retry the import.",
        );
      }

      // 6b. Lock the campaign_files CSV row to prevent a replacement race.
      //     SELECT ... FOR UPDATE blocks concurrent upsertCampaignFile()
      //     transactions until this import commits.
      const result = await tx.execute(sql`
        SELECT * FROM ${campaignFiles}
        WHERE campaign_id = ${campaignId}
          AND kind = 'csv'
        FOR UPDATE
      `);

      const csvFile = (result.rows[0] as { id: string; created_at: Date; pathname: string } | undefined) ?? null;
      if (!csvFile) {
        throw new AppError(
          "FILE_NOT_FOUND",
          "No CSV file is attached to this campaign.",
        );
      }

      // Verify the file version matches what we captured before parsing.
      // Compare by immutable identifier (pathname + created_at) rather than
      // timestamp alone, since timestamps can collide on rapid re-uploads.
      if (
        csvFile.pathname !== csv.pathname ||
        csvFile.created_at.getTime() !== csvCreatedAt.getTime()
      ) {
        throw new AppError(
          "VALIDATION_ERROR",
          "The CSV file was replaced after the import started. Previous leads are preserved. Please retry the import.",
        );
      }

      // 6c. Replacement safety: clear existing leads and issues in the same
      //     transaction as the new inserts. A re-uploaded CSV never leaves
      //     stale data mixed with the new import.
      await tx.execute(sql`DELETE FROM leads WHERE campaign_id = ${campaignId}`);
      await tx.execute(sql`DELETE FROM lead_issues WHERE campaign_id = ${campaignId}`);
      // A new CSV invalidates every derived AI entity and result for this
      // campaign. The cross-campaign ai_cache is keyed by input hash, so it is
      // safe to keep.
      await tx.execute(
        sql`DELETE FROM campaign_companies WHERE campaign_id = ${campaignId}`,
      );
      await tx.execute(
        sql`DELETE FROM campaign_titles WHERE campaign_id = ${campaignId}`,
      );

      // 6d. Insert accepted leads in batches.
      const leadInserts = acceptedLeads.map((lead) =>
        mapLeadToInsert(
          campaignId,
          lead,
          lead.rowNumber,
        ) as typeof leads.$inferInsert,
      );

      for (let offset = 0; offset < leadInserts.length; offset += IMPORT_BATCH_SIZE) {
        const batch = leadInserts.slice(offset, offset + IMPORT_BATCH_SIZE);
        await tx
          .insert(leads)
          .values(batch)
          .onConflictDoNothing({ target: [leads.campaignId, leads.emailNormalized] })
          .returning({ id: leads.id });
      }

      // 6e. Insert issues in batches.
      const issueInserts = allIssues.map((issue) =>
        mapIssueToInsert(campaignId, issue) as typeof leadIssues.$inferInsert,
      );
      for (let offset = 0; offset < issueInserts.length; offset += IMPORT_BATCH_SIZE) {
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

      // 6f. Recalculate authoritative counters from actual database results,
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

      // 6g. Update campaign counters from authoritative DB results.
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

      // 6h. Save CSV headers and row count to campaign_files.
      await tx
        .update(campaignFiles)
        .set({
          columns: parsed.headers,
          rowCount: parsed.rows.length,
        })
        .where(eq(campaignFiles.campaignId, campaignId));

      // 6i. Record completion event inside the transaction.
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

    // 6j. Job completed successfully - mark it as completed outside the
    //     transaction.
    await completeJob({
      jobId: jobContext.jobId,
      status: "completed",
      workerId: jobContext.workerId,
    });
  } catch (error) {
    // Mark the job as failed so it can be retried, only if we still own it.
    try {
      await completeJob({
        jobId: jobContext.jobId,
        status: "failed",
        lastError: error instanceof Error ? error.message : "Import failed.",
        workerId: jobContext.workerId,
      });
    } catch {
      // Job completion failure is secondary to the original error.
    }

    // Only update campaign status if this job is still the active owner.
    // A newer import may have already succeeded; don't overwrite its state.
    const stillOwnsJob = await lockJob(db, {
      jobId: jobContext.jobId,
      campaignId,
      workerId: jobContext.workerId,
    });
    if (stillOwnsJob) {
      await db.insert(processingEvents).values({
        campaignId,
        stage: "import",
        level: "error",
        message: `Import failed: ${error instanceof Error ? error.message : String(error)}`,
      });
      await db
        .update(campaigns)
        .set({
          status: "failed",
          lastError: error instanceof Error ? error.message : "Import failed.",
          updatedAt: new Date(),
        })
        .where(eq(campaigns.id, campaignId));
    }
    throw error;
  }

  return result;
}
