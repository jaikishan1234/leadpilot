import "server-only";

import { del, head, type HeadBlobResult } from "@vercel/blob";
import { handleUpload, type HandleUploadBody } from "@vercel/blob/client";

import { fileNameFromPathname, type CampaignFileKind } from "@/lib/file-rules";

import { AppError } from "../errors";
import {
  allowedContentTypesFor,
  assertFileExtension,
  assertFileSize,
  assertMimeType,
  assertPathnameForCampaign,
  getMaxFileBytes,
} from "../validation/campaign";
import { parseClientUploadPayload } from "../validation/upload";
import { assertFilePrefix, INSPECTION_PREFIX_BYTES } from "./inspect";

export interface VerifiedBlobUpload {
  blobUrl: string;
  pathname: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
}

/**
 * Handles the Vercel Blob client-token request.
 *
 * The token is short-lived and constrained to one campaign/kind pathname, the
 * allowed content types, and the configured size limit. This limits where a
 * client can write; it does not authenticate the caller.
 */
export async function createClientUploadResponse(
  request: Request,
  campaignId: string,
  kind: CampaignFileKind,
): Promise<Response> {
  let body: HandleUploadBody;
  try {
    body = (await request.json()) as HandleUploadBody;
  } catch {
    throw new AppError(
      "VALIDATION_ERROR",
      "The upload request body is not valid JSON.",
    );
  }

  const result = await handleUpload({
    request,
    body,
    onBeforeGenerateToken: async (pathname, clientPayload) => {
      const payload = parseClientUploadPayload(clientPayload);

      if (payload.kind !== kind) {
        throw new AppError(
          "VALIDATION_ERROR",
          "The upload file kind does not match this route.",
        );
      }

      assertPathnameForCampaign(pathname, campaignId, kind);
      assertFileExtension(pathname, kind);

      return {
        allowedContentTypes: [...allowedContentTypesFor(kind)],
        maximumSizeInBytes: getMaxFileBytes(kind),
        addRandomSuffix: false,
        allowOverwrite: false,
        validUntil: Date.now() + 10 * 60 * 1_000,
        cacheControlMaxAge: 60,
      };
    },
  });

  return Response.json(result, {
    headers: { "cache-control": "no-store" },
  });
}

async function readBlobPrefix(
  url: string,
  maxBytes: number,
): Promise<Uint8Array> {
  let response: Response;
  try {
    response = await fetch(url, {
      headers: { Range: `bytes=0-${maxBytes - 1}` },
      cache: "no-store",
    });
  } catch {
    throw new AppError(
      "UPLOAD_VERIFICATION_FAILED",
      "The uploaded file could not be read for inspection.",
    );
  }

  if (!response.ok) {
    throw new AppError(
      "UPLOAD_VERIFICATION_FAILED",
      "The uploaded file could not be read for inspection.",
    );
  }

  const reader = response.body?.getReader();
  if (!reader) return new Uint8Array();

  const chunks: Uint8Array[] = [];
  let total = 0;

  try {
    while (total < maxBytes) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value || value.byteLength === 0) continue;

      const remaining = maxBytes - total;
      const chunk =
        value.byteLength > remaining ? value.subarray(0, remaining) : value;
      chunks.push(chunk);
      total += chunk.byteLength;

      if (total >= maxBytes) {
        await reader.cancel().catch(() => undefined);
        break;
      }
    }
  } catch {
    throw new AppError(
      "UPLOAD_VERIFICATION_FAILED",
      "The uploaded file could not be read for inspection.",
    );
  }

  const result = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    result.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return result;
}

/**
 * Re-reads the blob metadata and inspects its bytes. Client-supplied size,
 * type, and URL are never trusted.
 */
export async function verifyBlobUpload({
  campaignId,
  kind,
  pathname,
}: {
  campaignId: string;
  kind: CampaignFileKind;
  pathname: string;
}): Promise<VerifiedBlobUpload> {
  let blob: HeadBlobResult;
  try {
    blob = await head(pathname);
  } catch {
    throw new AppError(
      "UPLOAD_VERIFICATION_FAILED",
      "The uploaded file could not be found in storage.",
    );
  }

  assertPathnameForCampaign(blob.pathname, campaignId, kind);
  assertFileExtension(blob.pathname, kind);
  assertMimeType(blob.contentType, kind);
  assertFileSize(blob.size, kind);

  const prefix = await readBlobPrefix(blob.url, INSPECTION_PREFIX_BYTES);
  assertFilePrefix(kind, prefix);

  return {
    blobUrl: blob.url,
    pathname: blob.pathname,
    fileName: fileNameFromPathname(blob.pathname),
    mimeType:
      blob.contentType ||
      (kind === "csv" ? "text/csv" : "application/pdf"),
    sizeBytes: blob.size,
  };
}

export async function deleteBlobs(pathnames: string[]): Promise<void> {
  if (pathnames.length === 0) return;
  await del(pathnames);
}

export async function deleteBlob(pathname: string): Promise<void> {
  await del(pathname);
}

/**
 * Reads the full text content of a blob. Used by the import service to
 * stream/read CSV files for parsing.
 */
export async function readBlobContent(pathname: string): Promise<string> {
  const blob = await head(pathname);
  const response = await fetch(blob.downloadUrl || blob.url, {
    cache: "no-store",
  });
  if (!response.ok) {
    throw new AppError(
      "UPLOAD_VERIFICATION_FAILED",
      "The uploaded file could not be read for import.",
    );
  }
  return response.text();
}

/** Reads the full bytes of a blob. Used for PDF text extraction. */
export async function readBlobBytes(pathname: string): Promise<Uint8Array> {
  const blob = await head(pathname);
  const response = await fetch(blob.downloadUrl || blob.url, {
    cache: "no-store",
  });
  if (!response.ok) {
    throw new AppError(
      "UPLOAD_VERIFICATION_FAILED",
      "The uploaded file could not be read.",
    );
  }
  return new Uint8Array(await response.arrayBuffer());
}

/** Returns the Blob URL that forces a download rather than inline display. */
export async function getBlobDownloadUrl(pathname: string): Promise<string> {
  const blob = await head(pathname);
  return blob.downloadUrl || blob.url;
}
