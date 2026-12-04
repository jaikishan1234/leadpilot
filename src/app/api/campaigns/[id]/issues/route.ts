import { isDatabaseConfigured } from "@/lib/env";

import { requireSession } from "@/server/auth/session";
import { getCampaignById } from "@/server/db/queries/campaigns";
import { listIssues } from "@/server/db/queries/issues";
import { AppError, jsonError } from "@/server/errors";
import { parseCampaignId } from "@/server/validation/campaign";
import { issueReasonSchema } from "@/lib/validation/enum-filters";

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
    await requireSession();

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

    let reasonValue:
      | "blank_email"
      | "malformed_email"
      | "duplicate_email"
      | "parse_error"
      | undefined;

    if (reason !== null) {
      const parsed = issueReasonSchema.safeParse(reason);
      if (!parsed.success) {
        throw new AppError(
          "VALIDATION_ERROR",
          `Invalid reason filter: ${reason}.`,
        );
      }
      reasonValue = parsed.data;
    }

    const result = await listIssues({
      campaignId,
      page: page ? Number(page) : undefined,
      pageSize: pageSize ? Number(pageSize) : undefined,
      reason: reasonValue,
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
