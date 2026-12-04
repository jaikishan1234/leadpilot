import "server-only";

import { isDatabaseConfigured } from "../../../../lib/env.ts";
import { assertWorkerAuthorized, resolveWorkerSecret } from "../../../../lib/worker-auth.ts";

import { AppError, jsonError } from "../../../../server/errors.ts";
import { runQualificationTick } from "../../../../server/qualification/service.ts";
import { getEligibleCampaignJobs } from "../../../../server/db/queries/jobs.ts";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// Vercel Hobby serverless functions are limited to 10 seconds. The worker
// invocation deadline is intentionally set well below that cap to leave room
// for authentication, database discovery, and response serialization.
// Campaigns are processed one at a time; the loop stops starting new work
// once the remaining budget is insufficient for another tick. Any unfinished
// work is rediscovered by the next scheduled run.
const WORKER_INVOCATION_BUDGET_MS = 7_000;
const CAMPAIGN_TIME_BUDGET_MS = 4_000;
const MAX_CAMPAIGNS_PER_RUN = 1;

/**
 * POST /api/cron/qualification
 *
 * Protected worker endpoint invoked by a scheduled external scheduler
 * (GitHub Actions). It discovers eligible qualification jobs and advances each
 * one with a single time-budgeted tick.
 *
 * Authentication is via a bearer token compared against WORKER_SECRET using a
 * timing-safe comparison. Origin checks are not used because the caller is a
 * scheduled service, not a browser.
 *
 * This route is intentionally excluded from the browser-session proxy matcher
 * (`src/proxy.ts` / `isPublicPath`). It must keep authenticating independently
 * so the GitHub Actions worker is not blocked by the administrator login.
 */
export async function POST(request: Request): Promise<Response> {
  try {
    const secret = resolveWorkerSecret();
    if (!secret) {
      throw new AppError(
        "INTERNAL_ERROR",
        "Worker secret is not configured.",
      );
    }

    // Validate credentials first, before any database access.
    assertWorkerAuthorized(request, secret);

    if (!isDatabaseConfigured()) {
      throw new AppError(
        "DATABASE_NOT_CONFIGURED",
        "The database is not configured.",
      );
    }

    const invocationStart = Date.now();
    const eligible = await getEligibleCampaignJobs(MAX_CAMPAIGNS_PER_RUN);

    const results: Array<{
      campaignId: string;
      jobId: string;
      claimed: boolean;
      done: boolean;
      hasMore: boolean;
      processed: { companies: number; titles: number; leads: number };
      error?: string;
    }> = [];

    for (const job of eligible) {
      // Stop starting new campaigns if there is not enough remaining budget
      // for another tick. Unfinished work stays eligible for the next run.
      const elapsedMs = Date.now() - invocationStart;
      if (elapsedMs + CAMPAIGN_TIME_BUDGET_MS > WORKER_INVOCATION_BUDGET_MS) {
        break;
      }

      try {
        const result = await runQualificationTick(
          job.campaignId,
          CAMPAIGN_TIME_BUDGET_MS,
        );
        results.push({
          campaignId: job.campaignId,
          jobId: job.jobId,
          claimed: result.claimed,
          done: result.done,
          hasMore: result.hasMore,
          processed: result.processed,
        });
      } catch (error) {
        // One campaign's failure must not prevent the others from being
        // processed. Transient errors are rescheduled inside
        // runQualificationTick; permanent or exhausted errors mark the job
        // failed so they do not block later runs.
        results.push({
          campaignId: job.campaignId,
          jobId: job.jobId,
          claimed: false,
          done: false,
          hasMore: true,
          processed: { companies: 0, titles: 0, leads: 0 },
          error:
            error instanceof Error ? error.message : "Unknown error.",
        });
      }
    }

    return Response.json(
      {
        ok: true,
        processed: results.length,
        results,
      },
      { headers: { "cache-control": "no-store" } },
    );
  } catch (error) {
    return jsonError(error);
  }
}
