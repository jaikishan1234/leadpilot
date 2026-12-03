import "server-only";

import { getEnv, isBlobConfigured } from "@/lib/env";
import { readBlobBytes, readBlobContent } from "./blob";
import { readLocalBytes, readLocalContent } from "./local";

export type StorageMode = "blob" | "local" | "unconfigured";

/**
 * Production always uses Vercel Blob. The local disk fallback exists only for
 * development when no Blob token is configured. A production deployment with
 * no token is explicitly "unconfigured" rather than silently writing to a
 * read-only serverless filesystem.
 */
export function getStorageMode(): StorageMode {
  if (isBlobConfigured()) return "blob";
  if (getEnv().NODE_ENV !== "production") return "local";
  return "unconfigured";
}

export function isStorageWritable(): boolean {
  return getStorageMode() !== "unconfigured";
}

/**
 * Reads the full text content of a stored file. Routes through the active
 * storage mode (Blob in production, local in development).
 */
export async function readStoredFile(pathname: string): Promise<string> {
  const mode = getStorageMode();

  if (mode === "blob") {
    return readBlobContent(pathname);
  }

  if (mode === "local") {
    return readLocalContent(pathname);
  }

  throw new Error("File storage is not configured.");
}

/** Reads the full bytes of a stored file (PDF extraction). */
export async function readStoredFileBytes(
  pathname: string,
): Promise<Uint8Array> {
  const mode = getStorageMode();

  if (mode === "blob") {
    return readBlobBytes(pathname);
  }

  if (mode === "local") {
    return readLocalBytes(pathname);
  }

  throw new Error("File storage is not configured.");
}
