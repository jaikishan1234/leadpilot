import "server-only";

import { isDatabaseConfigured } from "../../../../lib/env.ts";
import { resolveWorkerSecret } from "../../../../lib/worker-auth.ts";
import { handleWorkerRequest } from "../../../../lib/worker-route.ts";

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
 * The route is intentionally excluded from the browser-session proxy matcher
 * (`src/proxy.ts` / `isPublicPath`). It must keep authenticating independently
 * so the GitHub Actions worker is not blocked by the administrator login.
 */
export async function POST(request: Request): Promise<Response> {
  return handleWorkerRequest(request, {
    resolveSecret: resolveWorkerSecret,
    isDatabaseConfigured,
    getEligibleCampaignJobs,
    runQualificationTick,
    now: Date.now,
    invocationBudgetMs: WORKER_INVOCATION_BUDGET_MS,
    campaignTimeBudgetMs: CAMPAIGN_TIME_BUDGET_MS,
    maxCampaignsPerRun: MAX_CAMPAIGNS_PER_RUN,
  });
}
