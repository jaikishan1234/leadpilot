"use server";

import { revalidatePath } from "next/cache";

import { createJob, claimJob, failUnclaimedJob } from "@/server/db/queries/jobs";
import {
  importCsvForCampaign,
  type ImportCsvResult,
} from "@/server/import/service";
import { getCampaignById } from "@/server/db/queries/campaigns";
import { isDatabaseConfigured } from "@/lib/env";
import { activeJobConflictMessage } from "@/lib/jobs/conflict";
import { requireSession } from "@/server/auth/session";
import {
  actionFailure,
  AppError,
  type ActionResult,
} from "@/server/errors";
import { campaignIdSchema } from "@/server/validation/campaign";

/** State shape used by `useActionState` on the overview import form. */
export type ImportActionResult = ActionResult<ImportCsvResult> | null;

function assertDatabaseConfigured(): void {
  if (!isDatabaseConfigured()) {
    throw new AppError(
      "DATABASE_NOT_CONFIGURED",
      "The database is not configured. Add DATABASE_URL and run migrations.",
    );
  }
}

function assertCampaignId(value: string): string {
  const parsed = campaignIdSchema.safeParse(value);
  if (!parsed.success) {
    throw new AppError("VALIDATION_ERROR", "Invalid campaign id.");
  }
  return parsed.data;
}

/**
 * Server Action: start CSV import for a campaign with job-based concurrency
 * protection.
 *
 * Called from the campaign overview page. The import runs synchronously, while
 * `importCsvForCampaign` owns the campaign's `processing`/`ready`/`failed`
 * transitions and job completion. This wrapper only creates and claims the job.
 */
export async function startCampaignImport(
  campaignId: string,
): Promise<ActionResult<ImportCsvResult>> {
  try {
    await requireSession();
    assertDatabaseConfigured();
    const id = assertCampaignId(campaignId);

    const campaign = await getCampaignById(id);
    if (!campaign) {
      throw new AppError("CAMPAIGN_NOT_FOUND", "Campaign not found.");
    }

    // 1. Create a job. A live or paused job produces a CONFLICT AppError
    //    instead of a raw unique-constraint failure.
    const job = await createJob({
      campaignId: id,
      stage: "import",
    });

    // 2. Claim the job lease. If this unexpectedly fails, fail the queued job
    //    we just created without touching a lease owned by another worker.
    const workerId = `import-${id}-${Date.now()}-${Math.random()
      .toString(36)
      .slice(2)}`;

    let claimed;
    try {
      claimed = await claimJob(id, workerId);
    } catch (error) {
      await failUnclaimedJob(job.id, "The import could not be started.");
      throw error;
    }

    if (!claimed) {
      await failUnclaimedJob(
        job.id,
        "An import is already in progress for this campaign.",
      );
      throw new AppError("CONFLICT", activeJobConflictMessage());
    }

    // 3. Run the import. The service completes the job on success or failure
    //    only while this worker still owns the lease.
    const result = await importCsvForCampaign(id, {
      jobId: job.id,
      workerId,
    });

    return { ok: true, data: result };
  } catch (error) {
    return actionFailure(error);
  }
}

/**
 * Server Action wrapper for use with `useActionState` on a `<form>`.
 * Returns a user-safe success or failure state and revalidates the pages the
 * import affects.
 */
export async function startImportFromForm(
  _previousState: ImportActionResult,
  formData: FormData,
): Promise<ImportActionResult> {
  const rawCampaignId = formData.get("campaignId");
  if (typeof rawCampaignId !== "string" || !rawCampaignId) {
    return {
      ok: false,
      error: { code: "VALIDATION_ERROR", message: "Missing campaign id." },
    };
  }

  let campaignId: string;
  try {
    campaignId = assertCampaignId(rawCampaignId);
  } catch (error) {
    return actionFailure(error);
  }

  const result = await startCampaignImport(campaignId);

  revalidatePath("/campaigns");
  revalidatePath(`/campaigns/${campaignId}`);
  revalidatePath(`/campaigns/${campaignId}/leads`);
  revalidatePath(`/campaigns/${campaignId}/files`);

  return result;
}
