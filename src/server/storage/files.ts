import "server-only";

import { deleteBlobs } from "./blob";
import { getStorageMode } from "./index";
import { deleteLocalFile } from "./local";

/**
 * Best-effort cleanup of stored files. Database changes are committed first;
 * an orphaned blob or local file is preferable to losing the campaign record.
 */
export async function deleteStoredFiles(pathnames: string[]): Promise<void> {
  const unique = [...new Set(pathnames.filter((pathname) => pathname))];
  if (unique.length === 0) return;

  const mode = getStorageMode();

  if (mode === "blob") {
    try {
      await deleteBlobs(unique);
    } catch (error) {
      console.warn(
        "Could not delete one or more blobs:",
        error instanceof Error ? error.message : "unknown error",
      );
    }
    return;
  }

  if (mode === "local") {
    await Promise.allSettled(unique.map((pathname) => deleteLocalFile(pathname)));
  }
}
