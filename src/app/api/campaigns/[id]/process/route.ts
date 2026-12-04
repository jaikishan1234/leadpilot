import { isDatabaseConfigured } from "@/lib/env";

import { requireSession } from "@/server/auth/session";
import { getCampaignById } from "@/server/db/queries/campaigns";
import { AppError, jsonError } from "@/server/errors";
import { assertTrustedOrigin } from "@/server/security/origin";
import { rateLimitRequest } from "@/server/security/rate-limit";
import { createJob, claimJob, failUnclaimedJob } from "@/server/db/queries/jobs";
import { activeJobConflictMessage } from "@/lib/jobs/conflict";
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
 *   1. Creates a job row; a live or paused job returns a clean conflict
 *   2. Claims the job lease (prevents concurrent imports for the same campaign)
 *   3. Runs the import synchronously within the request
 *   4. The import service marks the job and campaign completed or failed while
 *      it still owns the lease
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
  let claimed = false;

  try {
    await requireSession();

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

    // 1. Create a job. A live or paused job returns a clean CONFLICT error.
    const job = await createJob({
      campaignId,
      stage: "import",
    });
    jobId = job.id;

    // 2. Claim the job lease. The workerId is a unique identifier for this
    //    request.
    workerId = `import-${campaignId}-${Date.now()}-${Math.random()
      .toString(36)
      .slice(2)}`;
    claimed = Boolean(await claimJob(campaignId, workerId));

    if (!claimed) {
      await failUnclaimedJob(
        job.id,
        "An import is already in progress for this campaign.",
      );
      throw new AppError("CONFLICT", activeJobConflictMessage());
    }

    // 3. Run the import with job context for concurrency protection. The
    //    service marks the job and campaign completed or failed while it owns
    //    the lease.
    const result = await importCsvForCampaign(campaignId, {
      jobId,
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
    // If the job was created but never claimed, fail it safely. Once claimed,
    // importCsvForCampaign owns failure recording and job completion.
    if (jobId && !claimed) {
      try {
        await failUnclaimedJob(
          jobId,
          error instanceof Error ? error.message : "Import failed.",
        );
      } catch {
        // Job cleanup failure is secondary to the original error.
      }
    }

    return jsonError(error);
  }
}
