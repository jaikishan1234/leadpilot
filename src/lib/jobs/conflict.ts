/**
 * Helpers for translating the active-job uniqueness constraint into a
 * user-safe conflict. Kept dependency-free so the Node test runner can import
 * it directly and so both API routes and server actions share one message.
 */

export type ActiveJobStatus = "queued" | "running" | "paused";

export const ACTIVE_JOB_STATUSES: readonly ActiveJobStatus[] = [
  "queued",
  "running",
  "paused",
];

/**
 * PostgreSQL raises SQLSTATE 23505 for the partial unique index that allows at
 * most one active job per campaign. Neon exposes both `constraint` and a
 * human-readable `message`; Drizzle may wrap the driver error in a
 * `DrizzleQueryError` whose `cause` holds the original, so walk the cause
 * chain as well.
 */
export function isActiveJobConstraintError(
  error: unknown,
  depth = 0,
): boolean {
  if (!error || typeof error !== "object" || depth > 3) return false;

  const candidate = error as {
    code?: unknown;
    constraint?: unknown;
    message?: unknown;
    cause?: unknown;
  };

  if (candidate.code === "23505") {
    if (candidate.constraint === "jobs_active_campaign_uq") return true;

    if (
      typeof candidate.message === "string" &&
      candidate.message.includes("jobs_active_campaign_uq")
    ) {
      return true;
    }
  }

  return isActiveJobConstraintError(candidate.cause, depth + 1);
}

/**
 * A paused job is deliberate and must never be silently replaced. Live jobs
 * get the generic "already in progress" message.
 */
export function activeJobConflictMessage(status?: string | null): string {
  if (status === "paused") {
    return "This campaign has a paused job. Resume it before starting another import or qualification.";
  }

  return "Another import or qualification is already in progress for this campaign. Wait for it to finish and try again.";
}
