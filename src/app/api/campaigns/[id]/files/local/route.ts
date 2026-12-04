import { isDatabaseConfigured } from "@/lib/env";
import {
  buildStoragePathname,
  fileNameFromPathname,
  formatBytes,
  normalizeMimeType,
  type CampaignFileKind,
} from "@/lib/file-rules";

import { getCampaignById } from "@/server/db/queries/campaigns";
import {
  getCampaignFile,
  upsertCampaignFile,
} from "@/server/db/queries/files";
import { requireSession } from "@/server/auth/session";
import { AppError, jsonError } from "@/server/errors";
import { assertTrustedOrigin } from "@/server/security/origin";
import { rateLimitRequest } from "@/server/security/rate-limit";
import { getStorageMode } from "@/server/storage";
import {
  assertFilePrefix,
  INSPECTION_PREFIX_BYTES,
} from "@/server/storage/inspect";
import {
  deleteLocalFile,
  readLocalPrefix,
  saveLocalStream,
} from "@/server/storage/local";
import {
  assertFileExtension,
  assertFileSize,
  assertMimeType,
  getMaxFileBytes,
  parseCampaignId,
  parseFileKind,
} from "@/server/validation/campaign";
import { decodeFileNameHeader } from "@/server/validation/upload";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

/**
 * Development-only upload endpoint used when BLOB_READ_WRITE_TOKEN is absent.
 * The production path uploads directly to Vercel Blob and uses the attach route.
 */
export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  let campaignId: string | null = null;
  let kind: CampaignFileKind | null = null;
  let savedPathname: string | null = null;
  let committed = false;

  try {
    await requireSession();

    const { id } = await params;
    campaignId = parseCampaignId(id);

    assertTrustedOrigin(request);
    rateLimitRequest(request, "upload:local", 30, 10 * 60 * 1_000);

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

    if (getStorageMode() !== "local") {
      throw new AppError(
        "STORAGE_NOT_CONFIGURED",
        "Local uploads are only available in development when Blob is not configured.",
      );
    }

    kind = parseFileKind(new URL(request.url).searchParams.get("kind"));
    const fileName = decodeFileNameHeader(request.headers.get("x-file-name"));
    const declaredType = request.headers.get("content-type") ?? "";

    assertFileExtension(fileName, kind);
    assertMimeType(declaredType, kind);

    const maxBytes = getMaxFileBytes(kind);
    const contentLength = request.headers.get("content-length");
    if (contentLength) {
      const declaredSize = Number(contentLength);
      if (Number.isFinite(declaredSize) && declaredSize > maxBytes) {
        throw new AppError(
          "FILE_TOO_LARGE",
          `The uploaded file is too large. The limit is ${formatBytes(maxBytes)}.`,
          { maxBytes },
        );
      }
    }

    if (!request.body) {
      throw new AppError("VALIDATION_ERROR", "The upload body is empty.");
    }

    const pathname = buildStoragePathname(campaignId, kind, fileName);
    savedPathname = pathname;

    const { sizeBytes } = await saveLocalStream(
      pathname,
      request.body,
      maxBytes,
    );

    assertFileSize(sizeBytes, kind);
    const prefix = await readLocalPrefix(pathname, INSPECTION_PREFIX_BYTES);
    assertFilePrefix(kind, prefix);

    const normalizedType = normalizeMimeType(declaredType);
    const mimeType =
      normalizedType && normalizedType !== "application/octet-stream"
        ? normalizedType
        : kind === "csv"
          ? "text/csv"
          : "application/pdf";

    const result = await upsertCampaignFile({
      campaignId,
      kind,
      blobUrl: `/api/campaigns/${campaignId}/files/${kind}/download`,
      pathname,
      fileName: fileNameFromPathname(pathname),
      mimeType,
      sizeBytes,
    });
    committed = true;

    if (result.previousPathname && result.previousPathname !== pathname) {
      await deleteLocalFile(result.previousPathname).catch(() => undefined);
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
    if (!committed && savedPathname && kind && campaignId) {
      try {
        const current = await getCampaignFile(campaignId, kind);
        if (current?.pathname !== savedPathname) {
          await deleteLocalFile(savedPathname);
        }
      } catch {
        // Best-effort cleanup only.
      }
    }

    return jsonError(error);
  }
}
