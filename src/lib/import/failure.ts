/**
 * User-facing copy for import failures.
 *
 * Only expected `AppError` messages are passed through. Unexpected errors are
 * reduced to this fallback so database constraint text and storage internals
 * never reach the UI or the campaign's `last_error` column.
 */
export const IMPORT_FAILURE_FALLBACK =
  "The CSV import failed before it could finish. Please try again.";

/**
 * Shown when the stored CSV cannot be read. Storage internals (bucket names,
 * signed URLs, provider errors) must never reach the user.
 */
export const STORAGE_READ_FAILURE =
  "The CSV file could not be read. Upload it again on the Files page.";

export function importFailureMessage(
  appMessage: string | null | undefined,
): string {
  const trimmed = appMessage?.trim();
  return trimmed ? trimmed : IMPORT_FAILURE_FALLBACK;
}
