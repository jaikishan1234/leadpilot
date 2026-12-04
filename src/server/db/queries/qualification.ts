import "server-only";

import { and, asc, count, eq, sql } from "drizzle-orm";

import {
  canFinalizeQualification,
  qualificationCompletionError,
} from "../../../lib/qualification-completion.ts";
import { AppError } from "../../errors.ts";
import { getDb } from "../client.ts";
import {
  aiCache,
  campaignCompanies,
  campaignTitles,
  campaigns,
  leads,
  processingEvents,
  type CampaignCompany,
  type NewAiCacheEntry,
} from "../schema.ts";

/* -------------------------------------------------------------------------- */
/* Types                                                                       */
/* -------------------------------------------------------------------------- */

export type CampaignStage = (typeof campaigns.$inferSelect)["stage"];

export interface CompanyClassificationUpdate {
  companyKey: string;
  fit: "fit" | "no_fit";
  confidence: number | null;
  reason: string | null;
}

export interface TitleClassificationUpdate {
  titleKey: string;
  fit: "fit" | "no_fit";
  confidence: number | null;
  reason: string | null;
}

export interface PendingTitle {
  titleKey: string;
  title: string;
  seniority: string | null;
  department: string | null;
}

export interface PostFitLead {
  id: string;
  emailOriginal: string | null;
  companyDomain: string | null;
  companyWebsite: string | null;
  companyName: string | null;
  cleanedCompanyName: string | null;
}

export interface PostFitUpdate {
  id: string;
  status:
    | "qualified"
    | "dropped_personal_email"
    | "dropped_domain_mismatch"
    | "dropped_domain_unverifiable";
  reason: string;
  score: number;
}

export interface QualificationCounters {
  afterCleaning: number;
  companiesScored: number;
  companyFit: number;
  companyNoFit: number;
  titlesScored: number;
  titleFit: number;
  titleNoFit: number;
  personalEmailDropped: number;
  domainMismatchDropped: number;
  aiErrors: number;
  finalQualified: number;
}

/* -------------------------------------------------------------------------- */
/* Reset and preparation                                                       */
/* -------------------------------------------------------------------------- */

/**
 * Reset the current qualification results for a fresh run. Preprocessing and
 * cleaned names are intentionally preserved; only AI-derived fields, entity
 * rows, and lead statuses are cleared.
 */
export async function resetQualificationResults(
  campaignId: string,
): Promise<void> {
  const db = getDb();

  await db.transaction(async (tx) => {
    await tx.execute(
      sql`DELETE FROM campaign_companies WHERE campaign_id = ${campaignId}`,
    );
    await tx.execute(
      sql`DELETE FROM campaign_titles WHERE campaign_id = ${campaignId}`,
    );
    await tx.execute(sql`
      UPDATE leads
      SET status = 'imported',
          company_fit = NULL,
          company_fit_confidence = NULL,
          company_fit_reason = NULL,
          title_fit = NULL,
          title_fit_confidence = NULL,
          title_fit_reason = NULL,
          domain_match_reason = NULL,
          domain_match_score = NULL,
          updated_at = NOW()
      WHERE campaign_id = ${campaignId}
    `);
  });
}

/**
 * Create one company row per distinct company key and one title row per
 * distinct normalized title key. Existing rows are kept so a resumed run does
 * not rewind classifications that already completed.
 */
export async function prepareQualificationEntities(
  campaignId: string,
): Promise<void> {
  const db = getDb();

  await db.transaction(async (tx) => {
    await tx.execute(sql`
      INSERT INTO campaign_companies (
        campaign_id, company_key, company_name, cleaned_company_name,
        company_domain, company_website, industry, industry_tags,
        products_services, description, employee_count, employee_count_range,
        country, state, city
      )
      SELECT DISTINCT ON (company_key)
        campaign_id,
        company_key,
        company_name,
        cleaned_company_name,
        company_domain,
        company_website,
        company_industry,
        company_industry_tags,
        company_products_services,
        COALESCE(company_description, company_seo_description),
        company_employee_count,
        company_employee_count_range,
        company_country,
        company_state,
        company_city
      FROM leads
      WHERE campaign_id = ${campaignId}
        AND company_key IS NOT NULL
        AND company_key <> ''
      ORDER BY company_key, row_number ASC
      ON CONFLICT (campaign_id, company_key) DO NOTHING
    `);

    await tx.execute(sql`
      INSERT INTO campaign_titles (campaign_id, title_key, title)
      SELECT DISTINCT ON (title_key)
        campaign_id,
        title_key,
        title
      FROM leads
      WHERE campaign_id = ${campaignId}
        AND title_key IS NOT NULL
        AND title_key <> ''
        AND title IS NOT NULL
        AND title <> ''
      ORDER BY title_key, row_number ASC
      ON CONFLICT (campaign_id, title_key) DO NOTHING
    `);
  });
}

/* -------------------------------------------------------------------------- */
/* Pending work                                                                */
/* -------------------------------------------------------------------------- */

export async function getPendingCompanies(
  campaignId: string,
  limit: number,
): Promise<CampaignCompany[]> {
  const db = getDb();

  return db
    .select()
    .from(campaignCompanies)
    .where(
      and(
        eq(campaignCompanies.campaignId, campaignId),
        eq(campaignCompanies.status, "pending"),
      ),
    )
    .orderBy(asc(campaignCompanies.createdAt), asc(campaignCompanies.companyKey))
    .limit(limit);
}

export async function countPendingCompanies(
  campaignId: string,
): Promise<number> {
  const db = getDb();
  const [row] = await db
    .select({ value: count() })
    .from(campaignCompanies)
    .where(
      and(
        eq(campaignCompanies.campaignId, campaignId),
        eq(campaignCompanies.status, "pending"),
      ),
    );
  return Number(row?.value ?? 0);
}

/**
 * Pending titles that still have at least one lead that passed company fit.
 * The representative seniority/department is taken from the earliest such
 * lead, which keeps the model input stable across ticks.
 */
export async function getPendingTitles(
  campaignId: string,
  limit: number,
): Promise<PendingTitle[]> {
  const db = getDb();
  const result = await db.execute(sql`
    SELECT
      ct.title_key AS "titleKey",
      ct.title AS "title",
      representative.seniority AS "seniority",
      representative.department AS "department"
    FROM campaign_titles ct
    LEFT JOIN LATERAL (
      SELECT l.seniority, l.department
      FROM leads l
      WHERE l.campaign_id = ${campaignId}
        AND l.title_key = ct.title_key
        AND l.company_fit = 'fit'
      ORDER BY l.row_number ASC
      LIMIT 1
    ) representative ON TRUE
    WHERE ct.campaign_id = ${campaignId}
      AND ct.status = 'pending'
      AND EXISTS (
        SELECT 1
        FROM leads l
        WHERE l.campaign_id = ${campaignId}
          AND l.title_key = ct.title_key
          AND l.company_fit = 'fit'
          AND l.status = 'company_fit'
      )
    ORDER BY ct.created_at ASC, ct.title_key ASC
    LIMIT ${limit}
  `);

  return result.rows as unknown as PendingTitle[];
}

export async function countPendingTitles(
  campaignId: string,
): Promise<number> {
  const db = getDb();
  const result = await db.execute(sql`
    SELECT COUNT(*) AS "value"
    FROM campaign_titles ct
    WHERE ct.campaign_id = ${campaignId}
      AND ct.status = 'pending'
      AND EXISTS (
        SELECT 1
        FROM leads l
        WHERE l.campaign_id = ${campaignId}
          AND l.title_key = ct.title_key
          AND l.company_fit = 'fit'
          AND l.status = 'company_fit'
      )
  `);

  return Number((result.rows[0] as { value?: string | number } | undefined)?.value ?? 0);
}

export async function getPostFitLeads(
  campaignId: string,
  limit: number,
): Promise<PostFitLead[]> {
  const db = getDb();

  return db
    .select({
      id: leads.id,
      emailOriginal: leads.emailOriginal,
      companyDomain: leads.companyDomain,
      companyWebsite: leads.companyWebsite,
      companyName: leads.companyName,
      cleanedCompanyName: leads.cleanedCompanyName,
    })
    .from(leads)
    .where(
      and(
        eq(leads.campaignId, campaignId),
        eq(leads.status, "title_fit"),
        eq(leads.companyFit, "fit"),
        eq(leads.titleFit, "fit"),
      ),
    )
    .orderBy(asc(leads.rowNumber))
    .limit(limit);
}

export async function countPostFitLeads(campaignId: string): Promise<number> {
  const db = getDb();
  const [row] = await db
    .select({ value: count() })
    .from(leads)
    .where(
      and(
        eq(leads.campaignId, campaignId),
        eq(leads.status, "title_fit"),
        eq(leads.companyFit, "fit"),
        eq(leads.titleFit, "fit"),
      ),
    );
  return Number(row?.value ?? 0);
}

/* -------------------------------------------------------------------------- */
/* Classification persistence                                                  */
/* -------------------------------------------------------------------------- */

/**
 * Persist a batch of company classifications and update every lead at the
 * matching company key. `cacheEntries` contains only fresh model results; a
 * cached result is applied without being written back to the cache.
 */
export async function applyCompanyClassifications(input: {
  campaignId: string;
  updates: CompanyClassificationUpdate[];
  cacheEntries: NewAiCacheEntry[];
}): Promise<void> {
  if (input.updates.length === 0) return;

  const db = getDb();

  await db.transaction(async (tx) => {
    for (const update of input.updates) {
      const status = update.fit === "fit" ? "fit" : "no_fit";

      await tx
        .update(campaignCompanies)
        .set({
          status,
          fit: update.fit,
          confidence: update.confidence,
          reason: update.reason,
          attempts: sql`${campaignCompanies.attempts} + 1`,
          lastError: null,
          updatedAt: new Date(),
        })
        .where(
          and(
            eq(campaignCompanies.campaignId, input.campaignId),
            eq(campaignCompanies.companyKey, update.companyKey),
          ),
        );

      await tx
        .update(leads)
        .set({
          companyFit: update.fit,
          companyFitConfidence: update.confidence,
          companyFitReason: update.reason,
          status: update.fit === "fit" ? "company_fit" : "company_no_fit",
          updatedAt: new Date(),
        })
        .where(
          and(
            eq(leads.campaignId, input.campaignId),
            eq(leads.companyKey, update.companyKey),
            sql`status IN ('imported', 'company_fit', 'company_no_fit', 'error')`,
          ),
        );
    }

    if (input.cacheEntries.length > 0) {
      await tx
        .insert(aiCache)
        .values(input.cacheEntries)
        .onConflictDoNothing({
          target: [
            aiCache.stage,
            aiCache.promptHash,
            aiCache.inputKey,
            aiCache.inputHash,
          ],
        });
    }
  });
}

export async function markCompanyErrors(input: {
  campaignId: string;
  companyKeys: string[];
  message: string;
}): Promise<void> {
  if (input.companyKeys.length === 0) return;

  const db = getDb();

  await db.transaction(async (tx) => {
    for (const companyKey of input.companyKeys) {
      await tx
        .update(campaignCompanies)
        .set({
          status: "error",
          attempts: sql`${campaignCompanies.attempts} + 1`,
          lastError: input.message.slice(0, 1000),
          updatedAt: new Date(),
        })
        .where(
          and(
            eq(campaignCompanies.campaignId, input.campaignId),
            eq(campaignCompanies.companyKey, companyKey),
          ),
        );

      // The company row is terminal for this run, but its leads must not
      // stay `imported`: that would let the run finish "completed" with
      // leads the AI never scored. Mark them `error` so they show up in the
      // AI-error count and a re-run retries them.
      await tx
        .update(leads)
        .set({
          status: "error",
          companyFitReason: input.message.slice(0, 1_000),
          updatedAt: new Date(),
        })
        .where(
          and(
            eq(leads.campaignId, input.campaignId),
            eq(leads.companyKey, companyKey),
            eq(leads.status, "imported"),
          ),
        );
    }
  });
}

export async function applyTitleClassifications(input: {
  campaignId: string;
  updates: TitleClassificationUpdate[];
  cacheEntries: NewAiCacheEntry[];
}): Promise<void> {
  if (input.updates.length === 0) return;

  const db = getDb();

  await db.transaction(async (tx) => {
    for (const update of input.updates) {
      const status = update.fit === "fit" ? "fit" : "no_fit";

      await tx
        .update(campaignTitles)
        .set({
          status,
          fit: update.fit,
          confidence: update.confidence,
          reason: update.reason,
          attempts: sql`${campaignTitles.attempts} + 1`,
          lastError: null,
          updatedAt: new Date(),
        })
        .where(
          and(
            eq(campaignTitles.campaignId, input.campaignId),
            eq(campaignTitles.titleKey, update.titleKey),
          ),
        );

      await tx
        .update(leads)
        .set({
          titleFit: update.fit,
          titleFitConfidence: update.confidence,
          titleFitReason: update.reason,
          status: update.fit === "fit" ? "title_fit" : "title_no_fit",
          updatedAt: new Date(),
        })
        .where(
          and(
            eq(leads.campaignId, input.campaignId),
            eq(leads.titleKey, update.titleKey),
            eq(leads.companyFit, "fit"),
            eq(leads.status, "company_fit"),
          ),
        );
    }

    if (input.cacheEntries.length > 0) {
      await tx
        .insert(aiCache)
        .values(input.cacheEntries)
        .onConflictDoNothing({
          target: [
            aiCache.stage,
            aiCache.promptHash,
            aiCache.inputKey,
            aiCache.inputHash,
          ],
        });
    }
  });
}

export async function markTitleErrors(input: {
  campaignId: string;
  titleKeys: string[];
  message: string;
}): Promise<void> {
  if (input.titleKeys.length === 0) return;

  const db = getDb();

  await db.transaction(async (tx) => {
    for (const titleKey of input.titleKeys) {
      await tx
        .update(campaignTitles)
        .set({
          status: "error",
          attempts: sql`${campaignTitles.attempts} + 1`,
          lastError: input.message.slice(0, 1000),
          updatedAt: new Date(),
        })
        .where(
          and(
            eq(campaignTitles.campaignId, input.campaignId),
            eq(campaignTitles.titleKey, titleKey),
          ),
        );
    }
  });
}

/**
 * Apply deterministic post-fit outcomes in chunks using a single UPDATE FROM
 * VALUES statement per chunk, rather than one query per lead.
 */
export async function applyPostFitUpdates(
  campaignId: string,
  updates: PostFitUpdate[],
): Promise<void> {
  if (updates.length === 0) return;

  const db = getDb();
  const chunkSize = 200;

  for (let offset = 0; offset < updates.length; offset += chunkSize) {
    const chunk = updates.slice(offset, offset + chunkSize);
    const values = sql.join(
      chunk.map(
        (update) =>
          sql`(${update.id}::uuid, ${update.status}::text, ${update.reason}::text, ${update.score}::real)`,
      ),
      sql`, `,
    );

    await db.execute(sql`
      UPDATE leads AS l
      SET status = v.status::lead_status,
          domain_match_reason = v.reason,
          domain_match_score = v.score,
          updated_at = NOW()
      FROM (VALUES ${values}) AS v(id, status, reason, score)
      WHERE l.id = v.id
        AND l.campaign_id = ${campaignId}
    `);
  }
}

/* -------------------------------------------------------------------------- */
/* Counters and campaign state                                                 */
/* -------------------------------------------------------------------------- */

/**
 * Recompute qualification counters from the actual rows. This is cheap with
 * the existing campaign/status indexes and makes every retry idempotent.
 */
export async function refreshQualificationCounters(
  campaignId: string,
): Promise<QualificationCounters> {
  const db = getDb();

  const result = await db.execute(sql`
    SELECT
      (SELECT COUNT(*) FROM leads WHERE campaign_id = ${campaignId}) AS after_cleaning,
      (SELECT COUNT(*) FROM campaign_companies
        WHERE campaign_id = ${campaignId} AND status IN ('fit', 'no_fit')) AS companies_scored,
      (SELECT COUNT(*) FROM campaign_companies
        WHERE campaign_id = ${campaignId} AND status = 'fit') AS company_fit,
      (SELECT COUNT(*) FROM campaign_companies
        WHERE campaign_id = ${campaignId} AND status = 'no_fit') AS company_no_fit,
      (SELECT COUNT(*) FROM campaign_titles
        WHERE campaign_id = ${campaignId} AND status IN ('fit', 'no_fit')) AS titles_scored,
      (SELECT COUNT(*) FROM campaign_titles
        WHERE campaign_id = ${campaignId} AND status = 'fit') AS title_fit,
      (SELECT COUNT(*) FROM campaign_titles
        WHERE campaign_id = ${campaignId} AND status = 'no_fit') AS title_no_fit,
      (SELECT COUNT(*) FROM leads
        WHERE campaign_id = ${campaignId} AND status = 'dropped_personal_email') AS personal_email_dropped,
      (SELECT COUNT(*) FROM leads
        WHERE campaign_id = ${campaignId}
          AND status IN ('dropped_domain_mismatch', 'dropped_domain_unverifiable')) AS domain_mismatch_dropped,
      (
        (SELECT COUNT(*) FROM campaign_companies
          WHERE campaign_id = ${campaignId} AND status = 'error') +
        (SELECT COUNT(*) FROM campaign_titles
          WHERE campaign_id = ${campaignId} AND status = 'error')
      ) AS ai_errors,
      (SELECT COUNT(*) FROM leads
        WHERE campaign_id = ${campaignId} AND status = 'qualified') AS final_qualified
  `);

  const row = (result.rows[0] ?? {}) as Record<string, unknown>;
  const toNumber = (key: string): number => Number(row[key] ?? 0);

  const counters: QualificationCounters = {
    afterCleaning: toNumber("after_cleaning"),
    companiesScored: toNumber("companies_scored"),
    companyFit: toNumber("company_fit"),
    companyNoFit: toNumber("company_no_fit"),
    titlesScored: toNumber("titles_scored"),
    titleFit: toNumber("title_fit"),
    titleNoFit: toNumber("title_no_fit"),
    personalEmailDropped: toNumber("personal_email_dropped"),
    domainMismatchDropped: toNumber("domain_mismatch_dropped"),
    aiErrors: toNumber("ai_errors"),
    finalQualified: toNumber("final_qualified"),
  };

  await db
    .update(campaigns)
    .set({
      afterCleaning: counters.afterCleaning,
      companiesScored: counters.companiesScored,
      companyFit: counters.companyFit,
      companyNoFit: counters.companyNoFit,
      titlesScored: counters.titlesScored,
      titleFit: counters.titleFit,
      titleNoFit: counters.titleNoFit,
      personalEmailDropped: counters.personalEmailDropped,
      domainMismatchDropped: counters.domainMismatchDropped,
      aiErrors: counters.aiErrors,
      finalQualified: counters.finalQualified,
      updatedAt: new Date(),
    })
    .where(eq(campaigns.id, campaignId));

  return counters;
}

export async function setCampaignStage(
  campaignId: string,
  stage: CampaignStage,
): Promise<void> {
  const db = getDb();
  await db
    .update(campaigns)
    .set({ stage, updatedAt: new Date() })
    .where(eq(campaigns.id, campaignId));
}

export async function markCampaignProcessing(campaignId: string): Promise<void> {
  const db = getDb();
  await db
    .update(campaigns)
    .set({ status: "processing", updatedAt: new Date() })
    .where(eq(campaigns.id, campaignId));
}

export async function markCampaignQueued(campaignId: string): Promise<void> {
  const db = getDb();
  await db
    .update(campaigns)
    .set({ status: "queued", updatedAt: new Date() })
    .where(eq(campaigns.id, campaignId));
}

export interface QualificationRunSnapshot {
  campaignId: string;
  /** Effective company prompt (editable body plus fixed output contract). */
  companyPromptUsed: string;
  /** Effective title prompt (editable body plus fixed output contract). */
  titlePromptUsed: string;
  /** Base prompt hash covering both prompts, model, schema, and ICP. */
  promptHashUsed: string;
  /** Current base prompt hash (same as used when the run starts). */
  promptHash: string;
  llmModelUsed: string;
}

/**
 * Snapshot the exact prompts/model that produced this run and queue the
 * campaign at the first AI stage. Counters are zeroed here and then recomputed
 * from live rows so a re-run never carries stale numbers.
 */
export async function queueQualificationRun(
  input: QualificationRunSnapshot,
): Promise<void> {
  const db = getDb();

  await db.transaction(async (tx) => {
    await tx
      .update(campaigns)
      .set({
        companyPromptUsed: input.companyPromptUsed,
        titlePromptUsed: input.titlePromptUsed,
        promptHashUsed: input.promptHashUsed,
        promptHash: input.promptHash,
        llmModelUsed: input.llmModelUsed,
        promptsDirty: false,
        status: "queued",
        stage: "company_fit",
        startedAt: new Date(),
        completedAt: null,
        lastError: null,
        companiesScored: 0,
        companyFit: 0,
        companyNoFit: 0,
        titlesScored: 0,
        titleFit: 0,
        titleNoFit: 0,
        personalEmailDropped: 0,
        domainMismatchDropped: 0,
        aiErrors: 0,
        finalQualified: 0,
        updatedAt: new Date(),
      })
      .where(eq(campaigns.id, input.campaignId));

    await tx.insert(processingEvents).values({
      campaignId: input.campaignId,
      stage: "company_fit",
      level: "info",
      message: "Qualification started",
      metadata: {
        model: input.llmModelUsed,
        promptHash: input.promptHashUsed,
      },
    });
  });
}

export async function markCampaignFailed(
  campaignId: string,
  message: string,
): Promise<void> {
  const db = getDb();
  await db
    .update(campaigns)
    .set({
      status: "failed",
      lastError: message.slice(0, 2000),
      updatedAt: new Date(),
    })
    .where(eq(campaigns.id, campaignId));
}

/**
 * Finish the run: recompute authoritative counters, mark the campaign
 * completed, and record the final breakdown.
 */
export async function finalizeQualification(
  campaignId: string,
): Promise<QualificationCounters> {
  const db = getDb();

  // Never report a successful completion while a lead the company stage can
  // still classify is left in `imported`. Leads at a company whose AI call
  // failed are terminalized to `error` when that batch fails, so this guard
  // only fires for a genuinely inconsistent run; failing the run is better
  // than a false "completed".
  const [remaining] = await db
    .select({ value: count() })
    .from(leads)
    .where(
      and(
        eq(leads.campaignId, campaignId),
        eq(leads.status, "imported"),
        sql`${leads.companyKey} IS NOT NULL AND ${leads.companyKey} <> ''`,
      ),
    );
  const eligibleImportedLeads = Number(remaining?.value ?? 0);
  if (!canFinalizeQualification({ eligibleImportedLeads })) {
    throw new AppError(
      "VALIDATION_ERROR",
      qualificationCompletionError(eligibleImportedLeads),
    );
  }

  const counters = await refreshQualificationCounters(campaignId);

  const fallbackResult = await db.execute(sql`
    SELECT COUNT(*) AS value
    FROM leads
    WHERE campaign_id = ${campaignId}
      AND (
        (cleaned_full_name IS NULL AND full_name IS NOT NULL) OR
        (cleaned_company_name IS NULL AND company_name IS NOT NULL)
      )
  `);
  const cleaningFallbacks = Number(
    (fallbackResult.rows[0] as { value?: string | number } | undefined)?.value ??
      0,
  );

  await db.transaction(async (tx) => {
    await tx
      .update(campaigns)
      .set({
        status: "completed",
        stage: "done",
        completedAt: new Date(),
        lastError: null,
        updatedAt: new Date(),
      })
      .where(eq(campaigns.id, campaignId));

    await tx.insert(processingEvents).values({
      campaignId,
      stage: "finalize",
      level: counters.aiErrors > 0 ? "warning" : "info",
      message:
        counters.aiErrors > 0
          ? "Qualification completed with AI errors"
          : "Qualification completed",
      metadata: {
        ...counters,
        cleaningFallbacks,
      },
    });
  });

  return counters;
}
