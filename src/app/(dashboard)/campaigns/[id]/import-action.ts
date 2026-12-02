"use server";

import { createJob, claimJob, completeJob } from "@/server/db/queries/jobs";
import { importCsvForCampaign } from "@/server/import/service";
import { getCampaignById } from "@/server/db/queries/campaigns";
import { isDatabaseConfigured } from "@/lib/env";
import { AppError } from "@/server/errors";

/**
 * Server Action: start CSV import for a campaign with job-based concurrency
 * protection.
 *
 * Called from the campaign overview page. Runs the import synchronously;
 * for production-scale files this should be moved to a background job.
 */
export async function startCampaignImport(
  campaignId: string,
): Promise<{ ok: true; stats: Awaited<ReturnType<typeof importCsvForCampaign>> } | { ok: false; error: string }> {
  let jobId: string | null = null;
  let workerId: string | null = null;

  try {
    if (!isDatabaseConfigured()) {
      throw new AppError(
        "DATABASE_NOT_CONFIGURED",
        "The database is not configured.",
      );
    }

    const campaign = await getCampaignById(campaignId);
    if (!campaign) {
      throw new AppError("CAMPAIGN_NOT_FOUND", "Campaign not found.");
    }

    // 1. Create a job. Marks any previous active job for this campaign as failed.
    const job = await createJob({
      campaignId,
      stage: "import",
    });
    jobId = job.id;

    // 2. Claim the job lease.
    workerId = `import-${campaignId}-${Date.now()}`;
    const claimed = await claimJob(campaignId, workerId);
    if (!claimed) {
      await completeJob({
        jobId,
        status: "failed",
        lastError: "An import is already in progress for this campaign.",
        workerId,
      });
      return {
        ok: false,
        error: "An import is already in progress for this campaign. Please wait for it to finish before retrying.",
      };
    }

    // 3. Run the import with job context for concurrency protection.
    const result = await importCsvForCampaign(campaignId, {
      jobId,
      workerId,
    });

    // 4. Mark the job as completed.
    await completeJob({
      jobId,
      status: "completed",
      workerId,
    });

    return { ok: true, stats: result };
  } catch (error) {
    // Ensure the job is marked as failed on any error.
    if (jobId && workerId) {
      try {
        await completeJob({
          jobId,
          status: "failed",
          lastError: error instanceof Error ? error.message : "Import failed.",
          workerId,
        });
      } catch {
        // Job completion failure is secondary to the original error.
      }
    }

    return {
      ok: false,
      error: error instanceof Error ? error.message : "Import failed.",
    };
  }
}

/**
 * Server Action wrapper for use as a Next.js form action. Extracts the
 * campaign id from FormData and delegates to startCampaignImport.
 */
export async function startImportFromForm(formData: FormData): Promise<void> {
  const campaignId = formData.get("campaignId");
  if (typeof campaignId !== "string") {
    throw new Error("Missing campaign id.");
  }
  await startCampaignImport(campaignId);
}
