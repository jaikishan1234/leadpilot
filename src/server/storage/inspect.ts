import "server-only";

import { inspectFilePrefix, type SniffableFileKind } from "../../lib/content-sniff.ts";

import { AppError } from "../errors.ts";

/** Read at most this many bytes for Phase 2 content inspection. */
export const INSPECTION_PREFIX_BYTES = 8 * 1024;

export function assertFilePrefix(
  kind: SniffableFileKind,
  bytes: Uint8Array,
): void {
  const result = inspectFilePrefix(kind, bytes);
  if (!result.ok) {
    throw new AppError("UPLOAD_VERIFICATION_FAILED", result.reason);
  }
}
