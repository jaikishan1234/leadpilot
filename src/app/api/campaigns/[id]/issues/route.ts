import { isDatabaseConfigured } from "@/lib/env";

import { getCampaignById } from "@/server/db/queries/campaigns";
import { listIssues } from "@/server/db/queries/issues";
import { AppError, jsonError } from "@/server/errors";
import { parseCampaignId } from "@/server/validation/campaign";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * GET /api/campaigns/[id]/issues
 *
 * Paginated lead issues (dropped rows and parse errors).
 */
export async function GET(
  request: Request,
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

    const url = new URL(request.url);
    const page = url.searchParams.get("page");
    const pageSize = url.searchParams.get("pageSize");
    const reason = url.searchParams.get("reason");

    const result = await listIssues({
      campaignId,
      page: page ? Number(page) : undefined,
      pageSize: pageSize ? Number(pageSize) : undefined,
      reason: reason as "blank_email" | "malformed_email" | "duplicate_email" | "parse_error" | undefined,
    });

    return Response.json(
      {
        ok: true,
        issues: result.issues,
        pagination: {
          total: result.total,
          page: result.page,
          pageSize: result.pageSize,
          totalPages: result.totalPages,
        },
      },
      { headers: { "cache-control": "no-store" } },
    );
  } catch (error) {
    return jsonError(error);
  }
}
