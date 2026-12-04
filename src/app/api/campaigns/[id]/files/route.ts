import { isDatabaseConfigured } from "@/lib/env";
import type { CampaignFileKind } from "@/lib/file-rules";

import { requireSession } from "@/server/auth/session";
import { getCampaignById } from "@/server/db/queries/campaigns";
import {
  getCampaignFile,
  upsertCampaignFile,
} from "@/server/db/queries/files";
import { AppError, jsonError } from "@/server/errors";
import { assertTrustedOrigin } from "@/server/security/origin";
import { rateLimitRequest } from "@/server/security/rate-limit";
import { getStorageMode } from "@/server/storage";
import { verifyBlobUpload } from "@/server/storage/blob";
import { deleteStoredFiles } from "@/server/storage/files";
import {
  assertFileExtension,
  assertPathnameForCampaign,
  parseCampaignId,
} from "@/server/validation/campaign";
import { attachFileSchema } from "@/server/validation/upload";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  let campaignId: string | null = null;
  let cleanupPathname: string | null = null;
  let cleanupKind: CampaignFileKind | null = null;
  let committed = false;

  try {
    await requireSession();

    const { id } = await params;
    campaignId = parseCampaignId(id);

    assertTrustedOrigin(request);
    rateLimitRequest(request, "upload:attach", 60, 10 * 60 * 1_000);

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
        "Vercel Blob is not configured.",
      );
    }

    const body = await request.json().catch(() => null);
    const parsed = attachFileSchema.safeParse(body);
    if (!parsed.success) {
      throw new AppError(
        "VALIDATION_ERROR",
        parsed.error.issues[0]?.message ?? "Invalid upload metadata.",
      );
    }

    const { kind, pathname } = parsed.data;

    // Validate scope before any cleanup is possible: never delete a pathname
    // that is not inside this campaign and kind.
    assertPathnameForCampaign(pathname, campaignId, kind);
    assertFileExtension(pathname, kind);
    cleanupPathname = pathname;
    cleanupKind = kind;

    const verified = await verifyBlobUpload({ campaignId, kind, pathname });
    const result = await upsertCampaignFile({
      campaignId,
      kind,
      ...verified,
    });
    committed = true;

    if (
      result.previousPathname &&
      result.previousPathname !== verified.pathname
    ) {
      await deleteStoredFiles([result.previousPathname]);
    }

    return Response.json(
      {
        ok: true,
        file: {
          kind,
          fileName: result.file.fileName,
          sizeBytes: result.file.sizeBytes,
        },
      },
      { headers: { "cache-control": "no-store" } },
    );
  } catch (error) {
    if (!committed && cleanupPathname && cleanupKind && campaignId) {
      try {
        const current = await getCampaignFile(campaignId, cleanupKind);
        if (current?.pathname !== cleanupPathname) {
          await deleteStoredFiles([cleanupPathname]);
        }
      } catch {
        // Cleanup is best-effort; the original error is more useful.
      }
    }

    return jsonError(error);
  }
}
