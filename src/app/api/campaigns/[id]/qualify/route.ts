import { isDatabaseConfigured } from "@/lib/env";
import { serializeCampaignProgress } from "@/lib/campaign-progress";

import { assertLlmConfigured } from "@/server/ai/gemini";
import { requireSession } from "@/server/auth/session";
import { getCampaignById } from "@/server/db/queries/campaigns";
import { AppError, jsonError } from "@/server/errors";
import { startQualification } from "@/server/qualification/service";
import { assertTrustedOrigin } from "@/server/security/origin";
import { rateLimitRequest } from "@/server/security/rate-limit";
import { parseCampaignId } from "@/server/validation/campaign";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

/**
 * POST /api/campaigns/[id]/qualify
 *
 * Reset the current run, snapshot the prompts/model, create the job, and queue
 * the campaign. The browser then drives /tick until the run finishes.
 */
export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    await requireSession();

    const { id } = await params;
    const campaignId = parseCampaignId(id);

    assertTrustedOrigin(request);
    rateLimitRequest(request, "qualify:start", 12, 10 * 60 * 1_000);

    if (!isDatabaseConfigured()) {
      throw new AppError(
        "DATABASE_NOT_CONFIGURED",
        "The database is not configured.",
      );
    }

    assertLlmConfigured();

    const existing = await getCampaignById(campaignId);
    if (!existing) {
      throw new AppError("CAMPAIGN_NOT_FOUND", "Campaign not found.");
    }

    const result = await startQualification(campaignId);

    return Response.json(
      {
        ok: true,
        started: result.started,
        alreadyRunning: result.alreadyRunning,
        campaign: serializeCampaignProgress(result.campaign),
      },
      { headers: { "cache-control": "no-store" } },
    );
  } catch (error) {
    return jsonError(error);
  }
}
