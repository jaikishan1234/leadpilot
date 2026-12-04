import "server-only";

import { randomUUID } from "node:crypto";

import { matchEmailToCompany } from "../../lib/domain.ts";
import { getEnv } from "../../lib/env.ts";
import { hashObject } from "../../lib/hash.ts";
import {
  computeIcpHash,
  computePromptHash,
  effectiveCompanyPrompt,
  effectiveTitlePrompt,
  stagePromptHash,
} from "../../lib/icp/prompts.ts";
import { findIcpUsabilityIssues, icpDataSchema, type IcpData } from "../../lib/icp/schema.ts";
import { classifyBatch, getLlmModel, LlmRequestError } from "../ai/gemini.ts";
import {
  ClassificationValidationError,
  type Classification,
} from "../ai/schemas.ts";
import {
  getCachedClassifications,
  type CacheLookupItem,
  type CacheScope,
} from "../db/queries/ai-cache.ts";
import { getCampaignById } from "../db/queries/campaigns.ts";
import {
  claimJobForTick,
  completeJob,
  createJob,
  failUnclaimedJob,
  getActiveJob,
  releaseJobForTick,
  rescheduleJobForRetry,
} from "../db/queries/jobs.ts";
import {
  applyCompanyClassifications,
  applyPostFitUpdates,
  applyTitleClassifications,
  countPendingCompanies,
  countPendingTitles,
  countPostFitLeads,
  finalizeQualification,
  getPendingCompanies,
  getPendingTitles,
  getPostFitLeads,
  markCampaignFailed,
  markCampaignProcessing,
  markCampaignQueued,
  markCompanyErrors,
  markTitleErrors,
  prepareQualificationEntities,
  queueQualificationRun,
  refreshQualificationCounters,
  resetQualificationResults,
  setCampaignStage,
  type CompanyClassificationUpdate,
  type PostFitUpdate,
  type QualificationCounters,
  type TitleClassificationUpdate,
} from "../db/queries/qualification.ts";
import type { Campaign, CampaignCompany, NewAiCacheEntry } from "../db/schema.ts";
import { AppError, isAppError } from "../errors.ts";

/* -------------------------------------------------------------------------- */
/* Shared types and helpers                                                    */
/* -------------------------------------------------------------------------- */

const POST_FIT_BATCH_SIZE = 500;

export interface QualificationStartResult {
  started: boolean;
  alreadyRunning: boolean;
  campaign: Campaign;
}

export interface QualificationTickResult {
  claimed: boolean;
  busy: boolean;
  hasMore: boolean;
  done: boolean;
  campaign: Campaign | null;
  processed: {
    companies: number;
    titles: number;
    leads: number;
  };
  counters?: QualificationCounters;
}

interface CompanyPayload {
  key: string;
  name: string;
  domain: string | null;
  website: string | null;
  industry: string | null;
  industryTags: string | null;
  productsServices: string | null;
  description: string | null;
  employeeCount: number | null;
  employeeCountRange: string | null;
  location: string | null;
}

interface TitlePayload {
  key: string;
  title: string;
  seniority: string | null;
  department: string | null;
}

interface CompanyWorkItem {
  company: CampaignCompany;
  payload: CompanyPayload;
  inputHash: string;
}

interface TitleWorkItem {
  titleKey: string;
  title: string;
  payload: TitlePayload;
  inputHash: string;
}

function truncate(value: string | null, max: number): string | null {
  if (!value) return null;
  const trimmed = value.trim();
  if (trimmed.length <= max) return trimmed || null;
  return `${trimmed.slice(0, max - 1).trimEnd()}…`;
}

function readIcp(campaign: Campaign): IcpData {
  const parsed = icpDataSchema.safeParse(campaign.icpData ?? {});
  if (!parsed.success) {
    throw new AppError(
      "VALIDATION_ERROR",
      "The stored ICP data is invalid. Re-extract the ICP PDF before qualifying.",
    );
  }
  return parsed.data;
}

function companyPayload(company: CampaignCompany): CompanyPayload {
  const location = [company.city, company.state, company.country]
    .map((part) => part?.trim())
    .filter(Boolean)
    .join(", ");

  return {
    key: company.companyKey,
    name:
      company.cleanedCompanyName?.trim() ||
      company.companyName?.trim() ||
      company.companyKey,
    domain: company.companyDomain,
    website: company.companyWebsite,
    industry: company.industry,
    industryTags: truncate(company.industryTags, 300),
    productsServices: truncate(company.productsServices, 500),
    description: truncate(company.description, 1_000),
    employeeCount: company.employeeCount,
    employeeCountRange: company.employeeCountRange,
    location: location || null,
  };
}

function titlePayload(title: {
  titleKey: string;
  title: string;
  seniority: string | null;
  department: string | null;
}): TitlePayload {
  return {
    key: title.titleKey,
    title: title.title,
    seniority: title.seniority,
    department: title.department,
  };
}

function isFit(value: string | null | undefined): value is "fit" | "no_fit" {
  return value === "fit" || value === "no_fit";
}

function errorMessage(error: unknown): string {
  if (error instanceof Error && error.message.trim()) {
    return error.message.trim().slice(0, 1_000);
  }
  return "The AI request failed.";
}

function isFatalAiError(error: unknown): boolean {
  return error instanceof LlmRequestError && error.fatal;
}

/**
 * Classifies an error as a known transient provider/network failure that is
 * safe to retry. Conservative: only `LlmRequestError` with `fatal: false`
 * (timeouts, HTTP 408/409/425/429/5xx, empty or non-JSON responses) counts.
 * `AppError` codes (validation, not found, config, etc.) and all unknown
 * errors are permanent and are not retried automatically.
 */
export function isTransientError(error: unknown): boolean {
  if (error instanceof LlmRequestError && !error.fatal) {
    return true;
  }
  if (error instanceof AppError) {
    return false;
  }
  return false;
}

function chunk<T>(items: T[], size: number): T[][] {
  const chunks: T[][] = [];
  for (let offset = 0; offset < items.length; offset += size) {
    chunks.push(items.slice(offset, offset + size));
  }
  return chunks;
}

function cacheEntryForCompany(input: {
  campaignId: string;
  scope: CacheScope;
  item: CompanyWorkItem;
  result: Classification;
}): NewAiCacheEntry {
  return {
    campaignId: input.campaignId,
    stage: input.scope.stage,
    promptHash: input.scope.promptHash,
    inputKey: input.item.payload.key,
    inputHash: input.item.inputHash,
    model: input.scope.model,
    fit: input.result.fit,
    confidence: input.result.confidence,
    reason: input.result.reason,
    rawResponse: { ...input.result },
  };
}

function cacheEntryForTitle(input: {
  campaignId: string;
  scope: CacheScope;
  item: TitleWorkItem;
  result: Classification;
}): NewAiCacheEntry {
  return {
    campaignId: input.campaignId,
    stage: input.scope.stage,
    promptHash: input.scope.promptHash,
    inputKey: input.item.payload.key,
    inputHash: input.item.inputHash,
    model: input.scope.model,
    fit: input.result.fit,
    confidence: input.result.confidence,
    reason: input.result.reason,
    rawResponse: { ...input.result },
  };
}

/* -------------------------------------------------------------------------- */
/* Start                                                                       */
/* -------------------------------------------------------------------------- */

/**
 * Reset previous results, snapshot the exact prompts/model, create the job,
 * and queue the run. The actual AI work happens in `runQualificationTick` so
 * the browser can drive progress independently of the scheduled worker.
 */
export async function startQualification(
  campaignId: string,
): Promise<QualificationStartResult> {
  const campaign = await getCampaignById(campaignId);
  if (!campaign) {
    throw new AppError("CAMPAIGN_NOT_FOUND", "Campaign not found.");
  }

  if (campaign.status === "processing" || campaign.status === "queued") {
    return { started: false, alreadyRunning: true, campaign };
  }

  const activeJob = await getActiveJob(campaignId);
  if (activeJob) {
    return { started: false, alreadyRunning: true, campaign };
  }

  if (campaign.afterCleaning <= 0 || campaign.totalImported <= 0) {
    throw new AppError(
      "VALIDATION_ERROR",
      "Import the leads CSV before starting qualification.",
    );
  }

  const companyBody = campaign.companyPrompt?.trim();
  const titleBody = campaign.titlePrompt?.trim();
  if (!companyBody || !titleBody) {
    throw new AppError(
      "VALIDATION_ERROR",
      "Generate the company-fit and title-fit prompts from the ICP first.",
    );
  }

  const icp = readIcp(campaign);

  // Block qualification when the ICP is unusable or effectively empty, before
  // creating a job or resetting previous results. Preserve existing extraction
  // warnings; do not silently override a failed extraction.
  const usabilityIssues = findIcpUsabilityIssues(icp);
  if (usabilityIssues.length > 0) {
    throw new AppError(
      "VALIDATION_ERROR",
      "Cannot start qualification: the ICP is not usable. " +
        usabilityIssues.map((issue) => issue.message).join(" "),
      { issues: usabilityIssues },
    );
  }

  const model = getLlmModel();
  const companyPromptUsed = effectiveCompanyPrompt(companyBody);
  const titlePromptUsed = effectiveTitlePrompt(titleBody);
  const promptHash = computePromptHash({
    companyPrompt: companyPromptUsed,
    titlePrompt: titlePromptUsed,
    model,
    icpHash: computeIcpHash(icp),
  });

  // Create the job before touching previous results. If a job cannot be
  // created (for example, a live or paused job exists), the previous
  // qualification results stay intact.
  const job = await createJob({ campaignId, stage: "company_fit" });

  try {
    await resetQualificationResults(campaignId);
    await prepareQualificationEntities(campaignId);
    await queueQualificationRun({
      campaignId,
      companyPromptUsed,
      titlePromptUsed,
      promptHashUsed: promptHash,
      promptHash,
      llmModelUsed: model,
    });
    await refreshQualificationCounters(campaignId);
  } catch (error) {
    // Only expected AppError messages are safe to persist/display. A raw
    // database or queue error is reduced to a generic message so internals do
    // not leak through the campaign's lastError.
    const message = isAppError(error)
      ? error.message
      : "Qualification could not be started. Please try again.";

    await failUnclaimedJob(job.id, message);
    await markCampaignFailed(campaignId, message);
    throw error;
  }

  const refreshed = await getCampaignById(campaignId);
  if (!refreshed) {
    throw new AppError("CAMPAIGN_NOT_FOUND", "Campaign not found.");
  }

  return { started: true, alreadyRunning: false, campaign: refreshed };
}

/* -------------------------------------------------------------------------- */
/* Company fit                                                                 */
/* -------------------------------------------------------------------------- */

async function processCompanyBatch(input: {
  campaign: Campaign;
  scope: CacheScope;
  items: CompanyWorkItem[];
}): Promise<void> {
  try {
    const { results } = await classifyBatch({
      system: input.campaign.companyPromptUsed ?? "",
      payloadKey: "companies",
      items: input.items.map((item) => item.payload as unknown as Record<string, unknown> & { key: string }),
    });

    const byKey = new Map(results.map((result) => [result.key, result]));
    const updates: CompanyClassificationUpdate[] = [];
    const cacheEntries: NewAiCacheEntry[] = [];

    for (const item of input.items) {
      const result = byKey.get(item.payload.key);
      if (!result) {
        throw new ClassificationValidationError(
          "The model response omitted a requested company.",
          [`Missing key: ${item.payload.key}`],
        );
      }
      updates.push({
        companyKey: item.payload.key,
        fit: result.fit,
        confidence: result.confidence,
        reason: result.reason,
      });
      cacheEntries.push(
        cacheEntryForCompany({
          campaignId: input.campaign.id,
          scope: input.scope,
          item,
          result,
        }),
      );
    }

    await applyCompanyClassifications({
      campaignId: input.campaign.id,
      updates,
      cacheEntries,
    });
  } catch (error) {
    if (isFatalAiError(error)) throw error;

    await markCompanyErrors({
      campaignId: input.campaign.id,
      companyKeys: input.items.map((item) => item.payload.key),
      message: errorMessage(error),
    });
  }
}

async function runCompanyStage(
  campaign: Campaign,
  deadline: number,
): Promise<{ done: boolean; processed: number }> {
  const env = getEnv();
  const batchSize = env.AI_COMPANY_BATCH_SIZE;
  const concurrency = env.AI_CONCURRENCY;
  const model = campaign.llmModelUsed ?? getLlmModel();
  const promptHash = campaign.promptHashUsed;
  if (!promptHash) {
    throw new AppError(
      "VALIDATION_ERROR",
      "The qualification run has no prompt snapshot. Start qualification again.",
    );
  }

  const scope: CacheScope = {
    stage: "company_fit",
    promptHash: stagePromptHash(promptHash, "company_fit"),
    model,
  };

  let processed = 0;

  while (Date.now() < deadline) {
    const pending = await getPendingCompanies(campaign.id, batchSize * concurrency);
    if (pending.length === 0) {
      return { done: true, processed };
    }

    const workItems: CompanyWorkItem[] = pending.map((company) => {
      const payload = companyPayload(company);
      return {
        company,
        payload,
        inputHash: hashObject(payload),
      };
    });

    const lookups: CacheLookupItem[] = workItems.map((item) => ({
      key: item.payload.key,
      inputHash: item.inputHash,
    }));
    const cached = await getCachedClassifications(scope, lookups);

    const cachedUpdates: CompanyClassificationUpdate[] = [];
    const uncached: CompanyWorkItem[] = [];

    for (const item of workItems) {
      const row = cached.get(item.payload.key);
      if (row && isFit(row.fit) && row.inputHash === item.inputHash) {
        cachedUpdates.push({
          companyKey: item.payload.key,
          fit: row.fit,
          confidence: row.confidence,
          reason: row.reason,
        });
      } else {
        uncached.push(item);
      }
    }

    if (cachedUpdates.length > 0) {
      await applyCompanyClassifications({
        campaignId: campaign.id,
        updates: cachedUpdates,
        cacheEntries: [],
      });
      processed += cachedUpdates.length;
    }

    const batches = chunk(uncached, batchSize);
    while (batches.length > 0 && Date.now() < deadline) {
      const wave = batches.splice(0, concurrency);
      const outcomes = await Promise.allSettled(
        wave.map((items) =>
          processCompanyBatch({ campaign, scope, items }),
        ),
      );

      for (const outcome of outcomes) {
        if (outcome.status === "rejected" && isFatalAiError(outcome.reason)) {
          throw outcome.reason;
        }
      }

      processed += wave.reduce((sum, items) => sum + items.length, 0);
    }

    if (Date.now() >= deadline) break;
  }

  return { done: false, processed };
}

/* -------------------------------------------------------------------------- */
/* Title fit                                                                   */
/* -------------------------------------------------------------------------- */

async function processTitleBatch(input: {
  campaign: Campaign;
  scope: CacheScope;
  items: TitleWorkItem[];
}): Promise<void> {
  try {
    const { results } = await classifyBatch({
      system: input.campaign.titlePromptUsed ?? "",
      payloadKey: "titles",
      items: input.items.map((item) => item.payload as unknown as Record<string, unknown> & { key: string }),
    });

    const byKey = new Map(results.map((result) => [result.key, result]));
    const updates: TitleClassificationUpdate[] = [];
    const cacheEntries: NewAiCacheEntry[] = [];

    for (const item of input.items) {
      const result = byKey.get(item.payload.key);
      if (!result) {
        throw new ClassificationValidationError(
          "The model response omitted a requested title.",
          [`Missing key: ${item.payload.key}`],
        );
      }
      updates.push({
        titleKey: item.payload.key,
        fit: result.fit,
        confidence: result.confidence,
        reason: result.reason,
      });
      cacheEntries.push(
        cacheEntryForTitle({
          campaignId: input.campaign.id,
          scope: input.scope,
          item,
          result,
        }),
      );
    }

    await applyTitleClassifications({
      campaignId: input.campaign.id,
      updates,
      cacheEntries,
    });
  } catch (error) {
    if (isFatalAiError(error)) throw error;

    await markTitleErrors({
      campaignId: input.campaign.id,
      titleKeys: input.items.map((item) => item.payload.key),
      message: errorMessage(error),
    });
  }
}

async function runTitleStage(
  campaign: Campaign,
  deadline: number,
): Promise<{ done: boolean; processed: number }> {
  const env = getEnv();
  const batchSize = env.AI_TITLE_BATCH_SIZE;
  const concurrency = env.AI_CONCURRENCY;
  const model = campaign.llmModelUsed ?? getLlmModel();
  const promptHash = campaign.promptHashUsed;
  if (!promptHash) {
    throw new AppError(
      "VALIDATION_ERROR",
      "The qualification run has no prompt snapshot. Start qualification again.",
    );
  }

  const scope: CacheScope = {
    stage: "title_fit",
    promptHash: stagePromptHash(promptHash, "title_fit"),
    model,
  };

  let processed = 0;

  while (Date.now() < deadline) {
    const pending = await getPendingTitles(campaign.id, batchSize * concurrency);
    if (pending.length === 0) {
      return { done: true, processed };
    }

    const workItems: TitleWorkItem[] = pending.map((title) => {
      const payload = titlePayload(title);
      return {
        titleKey: title.titleKey,
        title: title.title,
        payload,
        inputHash: hashObject(payload),
      };
    });

    const lookups: CacheLookupItem[] = workItems.map((item) => ({
      key: item.payload.key,
      inputHash: item.inputHash,
    }));
    const cached = await getCachedClassifications(scope, lookups);

    const cachedUpdates: TitleClassificationUpdate[] = [];
    const uncached: TitleWorkItem[] = [];

    for (const item of workItems) {
      const row = cached.get(item.payload.key);
      if (row && isFit(row.fit) && row.inputHash === item.inputHash) {
        cachedUpdates.push({
          titleKey: item.payload.key,
          fit: row.fit,
          confidence: row.confidence,
          reason: row.reason,
        });
      } else {
        uncached.push(item);
      }
    }

    if (cachedUpdates.length > 0) {
      await applyTitleClassifications({
        campaignId: campaign.id,
        updates: cachedUpdates,
        cacheEntries: [],
      });
      processed += cachedUpdates.length;
    }

    const batches = chunk(uncached, batchSize);
    while (batches.length > 0 && Date.now() < deadline) {
      const wave = batches.splice(0, concurrency);
      const outcomes = await Promise.allSettled(
        wave.map((items) => processTitleBatch({ campaign, scope, items })),
      );

      for (const outcome of outcomes) {
        if (outcome.status === "rejected" && isFatalAiError(outcome.reason)) {
          throw outcome.reason;
        }
      }

      processed += wave.reduce((sum, items) => sum + items.length, 0);
    }

    if (Date.now() >= deadline) break;
  }

  return { done: false, processed };
}

/* -------------------------------------------------------------------------- */
/* Post-fit                                                                    */
/* -------------------------------------------------------------------------- */

function postFitUpdate(lead: {
  id: string;
  emailOriginal: string | null;
  companyDomain: string | null;
  companyWebsite: string | null;
  companyName: string | null;
  cleanedCompanyName: string | null;
}): PostFitUpdate {
  const match = matchEmailToCompany({
    email: lead.emailOriginal,
    companyDomain: lead.companyDomain,
    companyWebsite: lead.companyWebsite,
    companyName: lead.cleanedCompanyName ?? lead.companyName,
  });

  let status: PostFitUpdate["status"];
  if (match.keep) {
    status = "qualified";
  } else if (match.reason === "personal_email") {
    status = "dropped_personal_email";
  } else if (match.reason === "mismatch") {
    status = "dropped_domain_mismatch";
  } else {
    status = "dropped_domain_unverifiable";
  }

  return {
    id: lead.id,
    status,
    reason: `${match.reason}: ${match.detail}`,
    score: match.score,
  };
}

async function runPostFitStage(
  campaign: Campaign,
  deadline: number,
): Promise<{ done: boolean; processed: number }> {
  let processed = 0;

  while (Date.now() < deadline) {
    const leads = await getPostFitLeads(campaign.id, POST_FIT_BATCH_SIZE);
    if (leads.length === 0) {
      return { done: true, processed };
    }

    await applyPostFitUpdates(campaign.id, leads.map(postFitUpdate));
    processed += leads.length;

    if (Date.now() >= deadline) break;
  }

  return { done: false, processed };
}

/* -------------------------------------------------------------------------- */
/* Tick                                                                        */
/* -------------------------------------------------------------------------- */

/**
 * Run one time-budgeted qualification tick. The tick claims the campaign's job
 * lease, advances whatever stage is current, and releases the lease for the
 * next client tick when more work remains.
 *
 * `timeBudgetMs` overrides the default `WORKER_TIME_BUDGET_MS` for callers
 * that must stay under stricter function execution limits (for example, a
 * cron-driven worker on Vercel Hobby). Browser callers omit it and keep the
 * default budget.
 */
export async function runQualificationTick(
  campaignId: string,
  timeBudgetMs?: number,
): Promise<QualificationTickResult> {
  const workerId = `qualification-${campaignId}-${randomUUID()}`;
  const job = await claimJobForTick(campaignId, workerId);

  if (!job) {
    const active = await getActiveJob(campaignId);
    const campaign = await getCampaignById(campaignId);
    const busy = Boolean(
      active &&
        campaign &&
        (campaign.status === "processing" ||
          campaign.status === "queued" ||
          campaign.status === "paused"),
    );
    return {
      claimed: false,
      busy,
      hasMore: busy,
      done: campaign?.status === "completed",
      campaign,
      processed: { companies: 0, titles: 0, leads: 0 },
    };
  }

  const processed = { companies: 0, titles: 0, leads: 0 };

  try {
    await markCampaignProcessing(campaignId);

    let campaign = await getCampaignById(campaignId);
    if (!campaign) {
      throw new AppError("CAMPAIGN_NOT_FOUND", "Campaign not found.");
    }

    const deadline = Date.now() + (timeBudgetMs ?? getEnv().WORKER_TIME_BUDGET_MS);
    let done = false;
    let counters: QualificationCounters | undefined;

    while (!done && Date.now() < deadline) {
      campaign = await getCampaignById(campaignId);
      if (!campaign) {
        throw new AppError("CAMPAIGN_NOT_FOUND", "Campaign not found.");
      }

      switch (campaign.stage) {
        case "company_fit": {
          const result = await runCompanyStage(campaign, deadline);
          processed.companies += result.processed;
          await refreshQualificationCounters(campaignId);
          if (result.done) {
            await setCampaignStage(campaignId, "title_fit");
          }
          break;
        }
        case "title_fit": {
          const result = await runTitleStage(campaign, deadline);
          processed.titles += result.processed;
          await refreshQualificationCounters(campaignId);
          if (result.done) {
            await setCampaignStage(campaignId, "post_fit");
          }
          break;
        }
        case "post_fit": {
          const result = await runPostFitStage(campaign, deadline);
          processed.leads += result.processed;
          await refreshQualificationCounters(campaignId);
          if (result.done) {
            await setCampaignStage(campaignId, "finalize");
          }
          break;
        }
        case "finalize": {
          counters = await finalizeQualification(campaignId);
          done = true;
          break;
        }
        case "done": {
          done = true;
          break;
        }
        default: {
          throw new AppError(
            "VALIDATION_ERROR",
            "The campaign is not at a qualification stage. Start qualification first.",
          );
        }
      }
    }

    if (done) {
      await completeJob({ jobId: job.id, status: "completed", workerId });
      return {
        claimed: true,
        busy: false,
        hasMore: false,
        done: true,
        campaign: await getCampaignById(campaignId),
        processed,
        counters,
      };
    }

    await markCampaignQueued(campaignId);
    await releaseJobForTick(job.id, workerId);

    const counts = await refreshQualificationCounters(campaignId);
    return {
      claimed: true,
      busy: false,
      hasMore: true,
      done: false,
      campaign: await getCampaignById(campaignId),
      processed,
      counters: counts,
    };
  } catch (error) {
    const message = errorMessage(error);

    // Known transient provider/network failures are retried with exponential
    // backoff. Permanent errors and exhausted attempts mark the job failed.
    if (isTransientError(error) && job.attempts < job.maxAttempts) {
      const rescheduled = await rescheduleJobForRetry(
        job.id,
        job.campaignId,
        workerId,
        job.attempts,
        job.maxAttempts,
        message,
      );
      if (rescheduled) {
        // The job is queued for retry with a future run_after. Return
        // normally so the route records a tick that still has more work.
        // Stage checkpoints and AI cache entries are untouched, so completed
        // work is not repeated.
        const refreshed = await getCampaignById(campaignId);
        return {
          claimed: true,
          busy: false,
          hasMore: true,
          done: false,
          campaign: refreshed,
          processed,
          counters: undefined,
        };
      }
      // Reschedule failed (e.g., an ownership race). Fall through to mark
      // the job failed so it does not block later runs.
    }

    // Permanent error or attempts exhausted: mark the job failed.
    await markCampaignFailed(campaignId, message);
    await completeJob({
      jobId: job.id,
      status: "failed",
      lastError: message,
      workerId,
    });
    throw error;
  }
}

/** Convenience for progress UIs and tests. */
export async function countRemainingQualificationWork(
  campaignId: string,
): Promise<{ companies: number; titles: number; leads: number }> {
  const [companies, titles, leads] = await Promise.all([
    countPendingCompanies(campaignId),
    countPendingTitles(campaignId),
    countPostFitLeads(campaignId),
  ]);
  return { companies, titles, leads };
}
