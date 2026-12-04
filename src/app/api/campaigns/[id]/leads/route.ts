import { isDatabaseConfigured } from "@/lib/env";

import { requireSession } from "@/server/auth/session";
import { getCampaignById } from "@/server/db/queries/campaigns";
import { listLeads } from "@/server/db/queries/leads";
import { AppError, jsonError } from "@/server/errors";
import { parseCampaignId } from "@/server/validation/campaign";
import { leadStatusSchema } from "@/lib/validation/enum-filters";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * GET /api/campaigns/[id]/leads
 *
 * Paginated, filtered lead listing.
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
    const companyFit = url.searchParams.get("companyFit");
    const titleFit = url.searchParams.get("titleFit");
    const status = url.searchParams.get("status");
    const q = url.searchParams.get("q");

    let statusValue:
      | "imported"
      | "company_fit"
      | "company_no_fit"
      | "title_fit"
      | "title_no_fit"
      | "qualified"
      | "dropped_personal_email"
      | "dropped_domain_mismatch"
      | "dropped_domain_unverifiable"
      | "error"
      | undefined;

    if (status !== null) {
      const parsed = leadStatusSchema.safeParse(status);
      if (!parsed.success) {
        throw new AppError(
          "VALIDATION_ERROR",
          `Invalid status filter: ${status}.`,
        );
      }
      statusValue = parsed.data;
    }

    const result = await listLeads({
      campaignId,
      page: page ? Number(page) : undefined,
      pageSize: pageSize ? Number(pageSize) : undefined,
      companyFit: companyFit === "fit" || companyFit === "no_fit" ? companyFit : undefined,
      titleFit: titleFit === "fit" || titleFit === "no_fit" ? titleFit : undefined,
      status: statusValue,
      q: q ?? undefined,
    });

    return Response.json(
      {
        ok: true,
        leads: result.leads,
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
