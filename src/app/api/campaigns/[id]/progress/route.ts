import { isDatabaseConfigured } from "@/lib/env";

import { getCampaignById } from "@/server/db/queries/campaigns";
import { AppError, jsonError } from "@/server/errors";
import { parseCampaignId } from "@/server/validation/campaign";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * GET /api/campaigns/[id]/progress
 *
 * Polling payload for import/qualification progress.
 */
export async function GET(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const { id } = await params;
    const campaignId = parseCampaignId(id);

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

    return Response.json(
      {
        ok: true,
        campaign: {
          id: campaign.id,
          name: campaign.name,
          status: campaign.status,
          stage: campaign.stage,
          progress: computeProgress(campaign),
          stats: {
            totalImported: campaign.totalImported,
            parseErrors: campaign.parseErrors,
            blankEmails: campaign.blankEmails,
            malformedEmails: campaign.malformedEmails,
            duplicateEmails: campaign.duplicateEmails,
            afterCleaning: campaign.afterCleaning,
            companiesScored: campaign.companiesScored,
            companyFit: campaign.companyFit,
            companyNoFit: campaign.companyNoFit,
            titlesScored: campaign.titlesScored,
            titleFit: campaign.titleFit,
            titleNoFit: campaign.titleNoFit,
            personalEmailDropped: campaign.personalEmailDropped,
            domainMismatchDropped: campaign.domainMismatchDropped,
            aiErrors: campaign.aiErrors,
            finalQualified: campaign.finalQualified,
          },
          lastError: campaign.lastError,
          startedAt: campaign.startedAt,
          completedAt: campaign.completedAt,
        },
      },
      { headers: { "cache-control": "no-store" } },
    );
  } catch (error) {
    return jsonError(error);
  }
}

function computeProgress(campaign: {
  status: string;
  stage: string;
  totalImported: number;
  afterCleaning: number;
}): number {
  // Rough progress based on pipeline stage and counters.
  if (campaign.status === "completed") return 100;
  if (campaign.status === "failed") return 0;

  const stageWeights: Record<string, number> = {
    import: 0,
    clean: 25,
    company_fit: 50,
    title_fit: 75,
    post_fit: 90,
    finalize: 95,
    done: 100,
  };

  const base = stageWeights[campaign.stage] ?? 0;
  const stageProgress =
    campaign.stage === "clean" && campaign.totalImported > 0
      ? Math.min(25, (campaign.afterCleaning / campaign.totalImported) * 25)
      : 0;

  return Math.min(100, base + stageProgress);
}
