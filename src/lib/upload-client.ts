"use client";

import { upload } from "@vercel/blob/client";

import {
  buildStoragePathname,
  type CampaignFileKind,
} from "./file-rules.ts";

export type UploadStorageMode = "blob" | "local" | "unconfigured";

export type UploadProgressCallback = (percentage: number) => void;

export interface UploadCampaignFileInput {
  campaignId: string;
  kind: CampaignFileKind;
  file: File;
  storageMode: UploadStorageMode;
  onProgress?: UploadProgressCallback;
}

export type UploadCampaignFileResult =
  | { ok: true }
  | { ok: false; error: string };

function parseApiError(text: string): string {
  try {
    const body: unknown = JSON.parse(text);
    if (
      typeof body === "object" &&
      body !== null &&
      "error" in body &&
      typeof (body as { error?: unknown }).error === "object" &&
      (body as { error?: { message?: unknown } }).error !== null
    ) {
      const message = (body as { error: { message?: unknown } }).error.message;
      if (typeof message === "string" && message.trim()) return message;
    }
  } catch {
    // Fall through to the generic message.
  }
  return "The upload could not be saved. Please try again.";
}

async function readResponseError(response: Response): Promise<string> {
  return parseApiError(await response.text());
}

function uploadToLocalStorage(
  input: UploadCampaignFileInput,
): Promise<UploadCampaignFileResult> {
  return new Promise((resolve) => {
    const xhr = new XMLHttpRequest();
    xhr.open(
      "POST",
      `/api/campaigns/${input.campaignId}/files/local?kind=${input.kind}`,
    );
    xhr.setRequestHeader("x-file-name", encodeURIComponent(input.file.name));
    xhr.setRequestHeader(
      "content-type",
      input.file.type || "application/octet-stream",
    );

    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable && event.total > 0) {
        input.onProgress?.(
          Math.round((event.loaded / event.total) * 100),
        );
      }
    };

    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) {
        input.onProgress?.(100);
        resolve({ ok: true });
        return;
      }
      resolve({ ok: false, error: parseApiError(xhr.responseText) });
    };

    xhr.onerror = () =>
      resolve({
        ok: false,
        error: "The upload failed. Check your connection and try again.",
      });

    xhr.onabort = () =>
      resolve({ ok: false, error: "The upload was cancelled." });

    xhr.send(input.file);
  });
}

/**
 * Uploads one campaign file, then asks the server to verify and attach it.
 * The client never decides whether an upload is valid; it only reports progress
 * and surfaces the server's safe error message.
 */
export async function uploadCampaignFile(
  input: UploadCampaignFileInput,
): Promise<UploadCampaignFileResult> {
  if (input.storageMode === "unconfigured") {
    return {
      ok: false,
      error:
        "File storage is not configured. Add BLOB_READ_WRITE_TOKEN in production.",
    };
  }

  if (input.storageMode === "local") {
    return uploadToLocalStorage(input);
  }

  try {
    const pathname = buildStoragePathname(
      input.campaignId,
      input.kind,
      input.file.name,
    );

    const blob = await upload(pathname, input.file, {
      access: "private",
      handleUploadUrl: `/api/campaigns/${input.campaignId}/upload?kind=${input.kind}`,
      clientPayload: JSON.stringify({ kind: input.kind }),
      contentType: input.file.type || undefined,
      onUploadProgress: (event) => {
        input.onProgress?.(Math.round(event.percentage));
      },
    });

    const attach = await fetch(
      `/api/campaigns/${input.campaignId}/files`,
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ kind: input.kind, pathname: blob.pathname }),
      },
    );

    if (!attach.ok) {
      return { ok: false, error: await readResponseError(attach) };
    }

    input.onProgress?.(100);
    return { ok: true };
  } catch {
    return {
      ok: false,
      error: "The file upload failed. Please try again.",
    };
  }
}
