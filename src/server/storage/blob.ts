import "server-only";

import { del, get, head, type HeadBlobResult } from "@vercel/blob";
import { handleUpload, type HandleUploadBody } from "@vercel/blob/client";

import { fileNameFromPathname, type CampaignFileKind } from "../../lib/file-rules.ts";

import { AppError, isAppError } from "../errors.ts";
import {
  allowedContentTypesFor,
  assertFileExtension,
  assertFileSize,
  assertMimeType,
  assertPathnameForCampaign,
  getMaxFileBytes,
} from "../validation/campaign.ts";
import { parseClientUploadPayload } from "../validation/upload.ts";
import { assertFilePrefix, INSPECTION_PREFIX_BYTES } from "./inspect.ts";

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
  pathname: string,
  maxBytes: number,
  getFn: typeof get = get,
): Promise<Uint8Array> {
  let stream: ReadableStream<Uint8Array> | null;
  try {
    const result = await getFn(pathname, { access: "private" });
    if (!result || result.statusCode !== 200 || !result.stream) {
      throw new AppError(
        "UPLOAD_VERIFICATION_FAILED",
        "The uploaded file could not be read for inspection.",
      );
    }
    stream = result.stream;
  } catch (error) {
    if (isAppError(error)) throw error;
    throw new AppError(
      "UPLOAD_VERIFICATION_FAILED",
      "The uploaded file could not be read for inspection.",
    );
  }

  const reader = stream.getReader();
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
  } finally {
    reader.releaseLock();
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
}, headFn: typeof head = head, delFn: typeof del = del, getFn: typeof get = get): Promise<VerifiedBlobUpload> {
  let blob: HeadBlobResult;
  try {
    blob = await headFn(pathname);
  } catch {
    throw new AppError(
      "UPLOAD_VERIFICATION_FAILED",
      "The uploaded file could not be found in storage.",
    );
  }

  // Validate campaign/kind ownership before any cleanup deletion can occur.
  // A rejected object must never cause deletion outside the expected
  // campaign/kind namespace.
  assertPathnameForCampaign(blob.pathname, campaignId, kind);

  // Reject objects that are not in a private store. A client-supplied pathname
  // or URL never proves an object is private; only the store host does.
  if (!isPrivateBlobUrl(blob.url)) {
    try {
      await delFn(pathname);
    } catch {
      // Best-effort cleanup of a public object; the error below is primary.
    }
    throw new AppError(
      "UPLOAD_VERIFICATION_FAILED",
      "The uploaded file is not in a private store. Upload it again.",
    );
  }

  assertFileExtension(blob.pathname, kind);
  assertMimeType(blob.contentType, kind);
  assertFileSize(blob.size, kind);

  const prefix = await readBlobPrefix(blob.pathname, INSPECTION_PREFIX_BYTES, getFn);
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

/** True only when the blob URL resolves to a private Vercel Blob store host. */
export function isPrivateBlobUrl(url: string): boolean {
  try {
    const host = new URL(url).hostname;
    return host.includes(".private.blob.vercel-storage.com");
  } catch {
    return false;
  }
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
export async function readBlobContent(
  pathname: string,
  getFn: typeof get = get,
): Promise<string> {
  let stream: ReadableStream<Uint8Array>;
  try {
    const result = await getFn(pathname, { access: "private" });
    if (!result || result.statusCode !== 200 || !result.stream) {
      throw new AppError(
        "UPLOAD_VERIFICATION_FAILED",
        "The uploaded file could not be read for import.",
      );
    }
    stream = result.stream;
  } catch (error) {
    if (isAppError(error)) throw error;
    throw new AppError(
      "UPLOAD_VERIFICATION_FAILED",
      "The uploaded file could not be read for import.",
    );
  }
  const bytes = await readStreamToBytes(stream);
  return new TextDecoder().decode(bytes);
}

/** Reads the full bytes of a blob. Used for PDF text extraction. */
export async function readBlobBytes(
  pathname: string,
  getFn: typeof get = get,
): Promise<Uint8Array> {
  let stream: ReadableStream<Uint8Array>;
  try {
    const result = await getFn(pathname, { access: "private" });
    if (!result || result.statusCode !== 200 || !result.stream) {
      throw new AppError(
        "UPLOAD_VERIFICATION_FAILED",
        "The uploaded file could not be read.",
      );
    }
    stream = result.stream;
  } catch (error) {
    if (isAppError(error)) throw error;
    throw new AppError(
      "UPLOAD_VERIFICATION_FAILED",
      "The uploaded file could not be read.",
    );
  }
  return readStreamToBytes(stream);
}

/** Collects a ReadableStream into a single Uint8Array and releases the reader. */
async function readStreamToBytes(
  stream: ReadableStream<Uint8Array>,
): Promise<Uint8Array> {
  const chunks: Uint8Array[] = [];
  const reader = stream.getReader();
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value) chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const total = chunks.reduce((sum, c) => sum + c.byteLength, 0);
  const result = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    result.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return result;
}

/** Streams a private blob through the authenticated download route. */
export async function getBlobStream(
  pathname: string,
  getFn: typeof get = get,
): Promise<{
  stream: ReadableStream<Uint8Array>;
  sizeBytes: number;
  contentType: string;
}> {
  let stream: ReadableStream<Uint8Array>;
  let sizeBytes: number;
  let contentType: string;
  try {
    const result = await getFn(pathname, { access: "private" });
    if (!result || result.statusCode !== 200 || !result.stream) {
      throw new AppError("FILE_NOT_FOUND", "The stored file is no longer available.");
    }
    stream = result.stream;
    sizeBytes = result.blob.size;
    contentType = result.blob.contentType || "application/octet-stream";
  } catch (error) {
    if (isAppError(error)) throw error;
    throw new AppError("FILE_NOT_FOUND", "The stored file is no longer available.");
  }
  return { stream, sizeBytes, contentType };
}

/** Returns the Blob URL that forces a download rather than inline display. */
export async function getBlobDownloadUrl(pathname: string): Promise<string> {
  const blob = await head(pathname);
  return blob.downloadUrl || blob.url;
}
