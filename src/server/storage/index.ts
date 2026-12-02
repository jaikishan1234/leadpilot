import "server-only";

import { getEnv, isBlobConfigured } from "@/lib/env";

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
