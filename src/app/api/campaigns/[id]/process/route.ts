import { isDatabaseConfigured } from "@/lib/env";

import { getCampaignById } from "@/server/db/queries/campaigns";
import { AppError, jsonError } from "@/server/errors";
import { assertTrustedOrigin } from "@/server/security/origin";
import { rateLimitRequest } from "@/server/security/rate-limit";
import { createJob, claimJob, completeJob } from "@/server/db/queries/jobs";
import { parseCampaignId } from "@/server/validation/campaign";
import { importCsvForCampaign } from "@/server/import/service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

/**
 * POST /api/campaigns/[id]/process
 *
 * Starts CSV import for a campaign with job-based concurrency protection:
 *
 *   1. Creates a job row (marks any previous active job as failed)
 *   2. Claims the job lease (prevents concurrent imports for the same campaign)
 *   3. Runs the import synchronously within the request
 *   4. Completes the job as completed or failed
 *
 * The import runs synchronously within maxDuration. For larger files, this
 * would be moved to a background job worker in a later phase.
 */
export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  let jobId: string | null = null;
  let workerId: string | null = null;

  try {
    const { id } = await params;
    const campaignId = parseCampaignId(id);

    assertTrustedOrigin(request);
    rateLimitRequest(request, "campaign:process", 10, 10 * 60 * 1_000);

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

    // 1. Create a job. This marks any previous active job for this campaign as
    //    failed, ensuring only one active job exists at a time.
    const job = await createJob({
      campaignId,
      stage: "import",
    });
    jobId = job.id;

    // 2. Claim the job lease. The workerId is a unique identifier for this
    //    request. If claimJob returns null, another worker already claimed
    //    the job (concurrent import in progress).
    workerId = `import-${campaignId}-${Date.now()}`;
    const claimed = await claimJob(campaignId, workerId);
    if (!claimed) {
      await completeJob({
        jobId,
        status: "failed",
        lastError: "An import is already in progress for this campaign.",
        workerId,
      });
      throw new AppError(
        "INTERNAL_ERROR",
        "An import is already in progress for this campaign. Please wait for it to finish before retrying.",
      );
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

    return Response.json(
      {
        ok: true,
        campaignId: result.campaignId,
        stats: {
          totalRows: result.totalRows,
          acceptedLeads: result.acceptedLeads,
          blankEmails: result.blankEmails,
          malformedEmails: result.malformedEmails,
          duplicateEmails: result.duplicateEmails,
          parseErrors: result.parseErrors,
        },
      },
      { headers: { "cache-control": "no-store" } },
    );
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

    return jsonError(error);
  }
}
