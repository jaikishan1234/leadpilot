import { isDatabaseConfigured } from "@/lib/env";
import { contentDispositionAttachment } from "@/lib/http";

import { requireSession } from "@/server/auth/session";
import { getCampaignFile } from "@/server/db/queries/files";
import { AppError, jsonError } from "@/server/errors";
import { getStorageMode } from "@/server/storage";
import { getBlobStream } from "@/server/storage/blob";
import { openLocalDownload } from "@/server/storage/local";
import {
  parseCampaignId,
  parseFileKind,
} from "@/server/validation/campaign";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ id: string; kind: string }> },
) {
  try {
    await requireSession();

    const { id, kind: rawKind } = await params;
    const campaignId = parseCampaignId(id);
    const kind = parseFileKind(rawKind);

    if (!isDatabaseConfigured()) {
      throw new AppError(
        "DATABASE_NOT_CONFIGURED",
        "The database is not configured.",
      );
    }

    const file = await getCampaignFile(campaignId, kind);
    if (!file) {
      throw new AppError(
        "FILE_NOT_FOUND",
        "That file is not attached to this campaign.",
      );
    }

    const mode = getStorageMode();

    if (mode === "blob") {
      let stream: ReadableStream<Uint8Array>;
      let sizeBytes: number;
      let contentType: string;
      try {
        // Stream the private blob directly through this authenticated route.
        // Never redirect to the underlying Blob URL.
        const result = await getBlobStream(file.pathname);
        stream = result.stream;
        sizeBytes = result.sizeBytes;
        contentType = result.contentType;
      } catch {
        throw new AppError(
          "FILE_NOT_FOUND",
          "The stored file is no longer available.",
        );
      }

      return new Response(stream, {
        headers: {
          "content-type": contentType,
          "content-length": String(sizeBytes),
          "content-disposition": contentDispositionAttachment(file.fileName),
          "x-content-type-options": "nosniff",
          "cache-control": "private, no-store",
        },
      });
    }

    if (mode === "local") {
      const { stream, sizeBytes } = await openLocalDownload(file.pathname);

      return new Response(stream, {
        headers: {
          "content-type": file.mimeType || "application/octet-stream",
          "content-length": String(sizeBytes),
          "content-disposition": contentDispositionAttachment(file.fileName),
          "x-content-type-options": "nosniff",
          "cache-control": "no-store",
        },
      });
    }

    throw new AppError(
      "STORAGE_NOT_CONFIGURED",
      "File storage is not configured.",
    );
  } catch (error) {
    return jsonError(error);
  }
}
