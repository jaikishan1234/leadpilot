/**
 * Safe, minimal worker responses.
 *
 * This module has no `server-only` or database imports so the response shape
 * can be unit tested. Responses must never include campaign IDs, job IDs,
 * exception messages, stack traces, or provider/database details.
 */

export interface WorkerTickSummary {
  claimed: boolean;
  done: boolean;
  hasMore: boolean;
  processed: { companies: number; titles: number; leads: number };
  failed: boolean;
}

function jsonResponse(body: unknown, status: number): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
    },
  });
}

/** Consistent generic response for every authentication failure. */
export function workerUnauthorizedResponse(): Response {
  return jsonResponse({ ok: false, error: "unauthorized" }, 401);
}

/**
 * Generic response for missing/weak configuration and unexpected failures.
 * The same body is used for both so callers cannot distinguish them.
 */
export function workerInternalErrorResponse(): Response {
  return jsonResponse({ ok: false, error: "internal_error" }, 500);
}

/**
 * Successful worker response with aggregate operational status only. Internal
 * identifiers and per-campaign exception messages are deliberately omitted.
 */
export function buildWorkerSuccessResponse(
  results: readonly WorkerTickSummary[],
): Response {
  const failed = results.filter((result) => result.failed).length;

  return jsonResponse(
    {
      ok: true,
      processed: results.length,
      failed,
      results: results.map((result) => ({
        claimed: result.claimed,
        done: result.done,
        hasMore: result.hasMore,
        processed: result.processed,
        failed: result.failed,
      })),
    },
    200,
  );
}
