import { isDatabaseConfigured } from "@/lib/env";
import { serializeCampaignProgress } from "@/lib/campaign-progress";

import { assertLlmConfigured } from "@/server/ai/gemini";
import { requireSession } from "@/server/auth/session";
import { AppError, jsonError } from "@/server/errors";
import { runQualificationTick } from "@/server/qualification/service";
import { assertTrustedOrigin } from "@/server/security/origin";
import { rateLimitRequest } from "@/server/security/rate-limit";
import { parseCampaignId } from "@/server/validation/campaign";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

/**
 * POST /api/campaigns/[id]/tick
 *
 * One time-budgeted continuation tick. The client calls this until `hasMore`
 * is false, which replaces QStash for this phase while keeping the same
 * DB-backed job lease and idempotent stage checkpoints.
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
    rateLimitRequest(request, "qualify:tick", 240, 60 * 1_000);

    if (!isDatabaseConfigured()) {
      throw new AppError(
        "DATABASE_NOT_CONFIGURED",
        "The database is not configured.",
      );
    }

    assertLlmConfigured();

    const result = await runQualificationTick(campaignId);

    return Response.json(
      {
        ok: true,
        claimed: result.claimed,
        busy: result.busy,
        hasMore: result.hasMore,
        done: result.done,
        processed: result.processed,
        counters: result.counters ?? null,
        campaign: result.campaign
          ? serializeCampaignProgress(result.campaign)
          : null,
      },
      { headers: { "cache-control": "no-store" } },
    );
  } catch (error) {
    return jsonError(error);
  }
}
