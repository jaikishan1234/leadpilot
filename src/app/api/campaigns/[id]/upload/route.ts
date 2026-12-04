import { isDatabaseConfigured } from "@/lib/env";

import { requireSession } from "@/server/auth/session";
import { getCampaignById } from "@/server/db/queries/campaigns";
import { AppError, jsonError } from "@/server/errors";
import { assertTrustedOrigin } from "@/server/security/origin";
import { rateLimitRequest } from "@/server/security/rate-limit";
import { createClientUploadResponse } from "@/server/storage/blob";
import { getStorageMode } from "@/server/storage";
import {
  parseCampaignId,
  parseFileKind,
} from "@/server/validation/campaign";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    await requireSession();

    const { id } = await params;
    const campaignId = parseCampaignId(id);

    assertTrustedOrigin(request);
    rateLimitRequest(request, "upload:token", 30, 10 * 60 * 1_000);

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

    if (getStorageMode() !== "blob") {
      throw new AppError(
        "STORAGE_NOT_CONFIGURED",
        "Vercel Blob is not configured. Add BLOB_READ_WRITE_TOKEN to enable production uploads.",
      );
    }

    const kind = parseFileKind(
      new URL(request.url).searchParams.get("kind"),
    );

    return await createClientUploadResponse(request, campaignId, kind);
  } catch (error) {
    return jsonError(error);
  }
}
