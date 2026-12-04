import {
  assertWorkerAuthorized,
  isValidWorkerSecret,
} from "./worker-auth.ts";
import {
  buildWorkerSuccessResponse,
  workerInternalErrorResponse,
  workerUnauthorizedResponse,
  type WorkerTickSummary,
} from "./worker-response.ts";

export interface WorkerEligibleJob {
  campaignId: string;
  /** Present on real query results; never serialized into the response. */
  jobId?: string;
}

export interface WorkerTickResult {
  claimed: boolean;
  done: boolean;
  hasMore: boolean;
  processed: { companies: number; titles: number; leads: number };
}

export interface WorkerRouteDependencies {
  /** Resolve the configured worker secret, or `undefined` when missing/weak. */
  resolveSecret: () => string | undefined;
  isDatabaseConfigured: () => boolean;
  getEligibleCampaignJobs: (limit: number) => Promise<WorkerEligibleJob[]>;
  runQualificationTick: (
    campaignId: string,
    timeBudgetMs: number,
  ) => Promise<WorkerTickResult>;
  /** Injectable clock for deterministic tests. Defaults to `Date.now`. */
  now?: () => number;
  invocationBudgetMs?: number;
  campaignTimeBudgetMs?: number;
  maxCampaignsPerRun?: number;
}

const DEFAULT_INVOCATION_BUDGET_MS = 7_000;
const DEFAULT_CAMPAIGN_TIME_BUDGET_MS = 4_000;
const DEFAULT_MAX_CAMPAIGNS_PER_RUN = 1;

/**
 * Testable core of `POST /api/cron/qualification`.
 *
 * Ordering is security-relevant: configuration, then authentication, then
 * database access, then campaign discovery, then qualification work. Every
 * failure returns a generic response that omits internal identifiers and
 * exception details.
 */
export async function handleWorkerRequest(
  request: Request,
  dependencies: WorkerRouteDependencies,
): Promise<Response> {
  try {
    const secret = dependencies.resolveSecret();
    if (!isValidWorkerSecret(secret)) {
      // Fail closed for missing or weak configuration. Do not disclose which.
      return workerInternalErrorResponse();
    }

    // Authenticate before any database access or worker execution.
    try {
      assertWorkerAuthorized(request, secret);
    } catch {
      return workerUnauthorizedResponse();
    }

    if (!dependencies.isDatabaseConfigured()) {
      return workerInternalErrorResponse();
    }

    const now = dependencies.now ?? Date.now;
    const invocationBudgetMs =
      dependencies.invocationBudgetMs ?? DEFAULT_INVOCATION_BUDGET_MS;
    const campaignTimeBudgetMs =
      dependencies.campaignTimeBudgetMs ?? DEFAULT_CAMPAIGN_TIME_BUDGET_MS;
    const maxCampaignsPerRun =
      dependencies.maxCampaignsPerRun ?? DEFAULT_MAX_CAMPAIGNS_PER_RUN;

    const invocationStart = now();
    const eligible = await dependencies.getEligibleCampaignJobs(
      maxCampaignsPerRun,
    );

    const results: WorkerTickSummary[] = [];

    for (const job of eligible) {
      // Stop starting new campaigns if there is not enough remaining budget
      // for another tick. Unfinished work stays eligible for the next run.
      const elapsedMs = now() - invocationStart;
      if (elapsedMs + campaignTimeBudgetMs > invocationBudgetMs) {
        break;
      }

      try {
        const result = await dependencies.runQualificationTick(
          job.campaignId,
          campaignTimeBudgetMs,
        );
        results.push({
          claimed: result.claimed,
          done: result.done,
          hasMore: result.hasMore,
          processed: result.processed,
          failed: false,
        });
      } catch {
        // One campaign's failure must not prevent the others. The campaign and
        // job records already persist the diagnostic; the HTTP response only
        // records that this tick failed.
        console.error("Worker campaign tick failed.");
        results.push({
          claimed: false,
          done: false,
          hasMore: true,
          processed: { companies: 0, titles: 0, leads: 0 },
          failed: true,
        });
      }
    }

    return buildWorkerSuccessResponse(results);
  } catch (error) {
    // Server-side signal only. Never include the message in the response.
    console.error(
      "Worker invocation failed:",
      error instanceof Error ? error.name : "Unknown error",
    );
    return workerInternalErrorResponse();
  }
}
