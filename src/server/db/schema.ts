import { sql } from "drizzle-orm";
import {
  bigint,
  boolean,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  real,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

/* -------------------------------------------------------------------------- */
/* Enums                                                                       */
/* -------------------------------------------------------------------------- */

export const campaignStatusEnum = pgEnum("campaign_status", [
  "draft",
  "processing",
  "ready",
  "queued",
  "paused",
  "completed",
  "failed",
]);

export const campaignStageEnum = pgEnum("campaign_stage", [
  "import",
  "clean",
  "company_fit",
  "title_fit",
  "post_fit",
  "finalize",
  "done",
]);

export const leadStatusEnum = pgEnum("lead_status", [
  "imported",
  "company_fit",
  "company_no_fit",
  "title_fit",
  "title_no_fit",
  "qualified",
  "dropped_personal_email",
  "dropped_domain_mismatch",
  "dropped_domain_unverifiable",
  "error",
]);

export const jobStatusEnum = pgEnum("job_status", [
  "queued",
  "running",
  "paused",
  "completed",
  "failed",
]);

export const issueReasonEnum = pgEnum("issue_reason", [
  "blank_email",
  "malformed_email",
  "duplicate_email",
  "parse_error",
]);

export const campaignFileKindEnum = pgEnum("campaign_file_kind", [
  "csv",
  "icp",
]);

export const classificationStatusEnum = pgEnum("classification_status", [
  "pending",
  "fit",
  "no_fit",
  "error",
]);

/* -------------------------------------------------------------------------- */
/* campaigns                                                                   */
/* -------------------------------------------------------------------------- */

export const campaigns = pgTable(
  "campaigns",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    name: text("name").notNull(),
    status: campaignStatusEnum("status").notNull().default("draft"),
    stage: campaignStageEnum("stage").notNull().default("import"),

    // ICP
    targetSegment: text("target_segment"),
    icpText: text("icp_text"),
    icpData: jsonb("icp_data").$type<Record<string, unknown>>(),
    icpWarnings: jsonb("icp_warnings")
      .$type<string[]>()
      .notNull()
      .default(sql`'[]'::jsonb`),

    // Editable prompts. These are what the user can change between runs.
    companyPrompt: text("company_prompt"),
    titlePrompt: text("title_prompt"),
    promptVersion: integer("prompt_version").notNull().default(1),
    promptHash: text("prompt_hash"),
    promptsDirty: boolean("prompts_dirty").notNull().default(false),

    // Immutable snapshot of the prompts/model that produced the current
    // results. Written when qualification starts, so the final list always
    // shows the prompts that were actually used even if the editable
    // prompts change afterwards.
    companyPromptUsed: text("company_prompt_used"),
    titlePromptUsed: text("title_prompt_used"),
    promptHashUsed: text("prompt_hash_used"),
    llmModelUsed: text("llm_model_used"),

    // Counters (recomputed authoritatively at finalize)
    totalImported: integer("total_imported").notNull().default(0),
    parseErrors: integer("parse_errors").notNull().default(0),
    blankEmails: integer("blank_emails").notNull().default(0),
    malformedEmails: integer("malformed_emails").notNull().default(0),
    duplicateEmails: integer("duplicate_emails").notNull().default(0),
    afterCleaning: integer("after_cleaning").notNull().default(0),
    companiesScored: integer("companies_scored").notNull().default(0),
    companyFit: integer("company_fit").notNull().default(0),
    companyNoFit: integer("company_no_fit").notNull().default(0),
    titlesScored: integer("titles_scored").notNull().default(0),
    titleFit: integer("title_fit").notNull().default(0),
    titleNoFit: integer("title_no_fit").notNull().default(0),
    personalEmailDropped: integer("personal_email_dropped")
      .notNull()
      .default(0),
    domainMismatchDropped: integer("domain_mismatch_dropped")
      .notNull()
      .default(0),
    aiErrors: integer("ai_errors").notNull().default(0),
    finalQualified: integer("final_qualified").notNull().default(0),

    lastError: text("last_error"),

    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
    startedAt: timestamp("started_at", { withTimezone: true }),
    completedAt: timestamp("completed_at", { withTimezone: true }),
  },
  (table) => [
    index("campaigns_status_idx").on(table.status),
    index("campaigns_created_at_idx").on(table.createdAt),
  ],
);

/* -------------------------------------------------------------------------- */
/* campaign_files                                                              */
/* -------------------------------------------------------------------------- */

export const campaignFiles = pgTable(
  "campaign_files",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    campaignId: uuid("campaign_id")
      .notNull()
      .references(() => campaigns.id, { onDelete: "cascade" }),
    kind: campaignFileKindEnum("kind").notNull(),
    blobUrl: text("blob_url").notNull(),
    pathname: text("pathname").notNull(),
    fileName: text("file_name").notNull(),
    mimeType: text("mime_type").notNull(),
    sizeBytes: bigint("size_bytes", { mode: "number" }).notNull(),

    // CSV only: the original header names in their exact file order, and the
    // number of data rows parsed. `jsonb` does not preserve object key order,
    // so the order must be stored separately to reproduce the export.
    columns: jsonb("columns").$type<string[]>(),
    rowCount: integer("row_count"),

    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    // One active CSV and one active ICP file per campaign. A re-upload
    // replaces the previous row instead of creating an ambiguous second file.
    uniqueIndex("campaign_files_campaign_kind_uq").on(
      table.campaignId,
      table.kind,
    ),
  ],
);

/* -------------------------------------------------------------------------- */
/* leads                                                                       */
/* -------------------------------------------------------------------------- */

export const leads = pgTable(
  "leads",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    campaignId: uuid("campaign_id")
      .notNull()
      .references(() => campaigns.id, { onDelete: "cascade" }),
    rowNumber: integer("row_number").notNull(),

    emailOriginal: text("email_original"),
    emailNormalized: text("email_normalized").notNull(),

    firstName: text("first_name"),
    lastName: text("last_name"),
    fullName: text("full_name"),
    cleanedFullName: text("cleaned_full_name"),
    cleanedFirstName: text("cleaned_first_name"),
    cleanedLastName: text("cleaned_last_name"),

    title: text("title"),
    titleKey: text("title_key"),
    seniority: text("seniority"),
    department: text("department"),

    organization: text("organization"),
    companyName: text("company_name"),
    cleanedCompanyName: text("cleaned_company_name"),
    companyKey: text("company_key"),
    companyWebsite: text("company_website"),
    companyDomain: text("company_domain"),

    companyEmployeeCountRange: text("company_employee_count_range"),
    companyEmployeeCount: integer("company_employee_count"),

    companyIndustry: text("company_industry"),
    companyIndustryTags: text("company_industry_tags"),
    companyProductsServices: text("company_products_services"),
    companyDescription: text("company_description"),
    companySeoDescription: text("company_seo_description"),

    personCountry: text("person_country"),
    personState: text("person_state"),
    personCity: text("person_city"),
    companyCountry: text("company_country"),
    companyState: text("company_state"),
    companyCity: text("company_city"),

    companyAnnualRevenue: text("company_annual_revenue"),
    companyTotalFunding: text("company_total_funding"),
    companyLastFundingType: text("company_last_funding_type"),

    status: leadStatusEnum("status").notNull().default("imported"),

    companyFit: text("company_fit"),
    companyFitConfidence: real("company_fit_confidence"),
    companyFitReason: text("company_fit_reason"),

    titleFit: text("title_fit"),
    titleFitConfidence: real("title_fit_confidence"),
    titleFitReason: text("title_fit_reason"),

    // Domain-match audit for the post-fit stage.
    domainMatchReason: text("domain_match_reason"),
    domainMatchScore: real("domain_match_score"),

    rawData: jsonb("raw_data")
      .$type<Record<string, string>>()
      .notNull()
      .default(sql`'{}'::jsonb`),

    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (table) => [
    uniqueIndex("leads_campaign_email_uq").on(
      table.campaignId,
      table.emailNormalized,
    ),
    index("leads_campaign_status_idx").on(table.campaignId, table.status),
    index("leads_campaign_company_key_idx").on(
      table.campaignId,
      table.companyKey,
    ),
    index("leads_campaign_title_key_idx").on(table.campaignId, table.titleKey),
    index("leads_campaign_created_idx").on(
      table.campaignId,
      table.createdAt,
      table.id,
    ),
  ],
);

/* -------------------------------------------------------------------------- */
/* campaign_companies                                                          */
/* -------------------------------------------------------------------------- */

export const campaignCompanies = pgTable(
  "campaign_companies",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    campaignId: uuid("campaign_id")
      .notNull()
      .references(() => campaigns.id, { onDelete: "cascade" }),
    companyKey: text("company_key").notNull(),
    companyName: text("company_name"),
    cleanedCompanyName: text("cleaned_company_name"),
    companyDomain: text("company_domain"),
    companyWebsite: text("company_website"),

    industry: text("industry"),
    industryTags: text("industry_tags"),
    productsServices: text("products_services"),
    description: text("description"),

    employeeCount: integer("employee_count"),
    employeeCountRange: text("employee_count_range"),

    country: text("country"),
    state: text("state"),
    city: text("city"),

    status: classificationStatusEnum("status").notNull().default("pending"),
    fit: text("fit"),
    confidence: real("confidence"),
    reason: text("reason"),
    attempts: integer("attempts").notNull().default(0),
    lastError: text("last_error"),

    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (table) => [
    uniqueIndex("campaign_companies_campaign_key_uq").on(
      table.campaignId,
      table.companyKey,
    ),
    index("campaign_companies_campaign_status_idx").on(
      table.campaignId,
      table.status,
    ),
  ],
);

/* -------------------------------------------------------------------------- */
/* campaign_titles                                                             */
/* -------------------------------------------------------------------------- */

export const campaignTitles = pgTable(
  "campaign_titles",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    campaignId: uuid("campaign_id")
      .notNull()
      .references(() => campaigns.id, { onDelete: "cascade" }),
    titleKey: text("title_key").notNull(),
    title: text("title").notNull(),

    status: classificationStatusEnum("status").notNull().default("pending"),
    fit: text("fit"),
    confidence: real("confidence"),
    reason: text("reason"),
    attempts: integer("attempts").notNull().default(0),
    lastError: text("last_error"),

    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (table) => [
    uniqueIndex("campaign_titles_campaign_key_uq").on(
      table.campaignId,
      table.titleKey,
    ),
    index("campaign_titles_campaign_status_idx").on(
      table.campaignId,
      table.status,
    ),
  ],
);

/* -------------------------------------------------------------------------- */
/* lead_issues                                                                 */
/* -------------------------------------------------------------------------- */

export const leadIssues = pgTable(
  "lead_issues",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    campaignId: uuid("campaign_id")
      .notNull()
      .references(() => campaigns.id, { onDelete: "cascade" }),
    // Always known: the 1-based data row index in the source file. Required so
    // issue inserts can be made idempotent across worker retries.
    rowNumber: integer("row_number").notNull(),
    reason: issueReasonEnum("reason").notNull(),
    email: text("email"),
    message: text("message"),
    rawRow: jsonb("raw_row").$type<Record<string, string>>(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    // Import is resumable: a retried batch must not duplicate its issue rows.
    // Insert with ON CONFLICT (campaign_id, row_number, reason) DO NOTHING.
    uniqueIndex("lead_issues_campaign_row_reason_uq").on(
      table.campaignId,
      table.rowNumber,
      table.reason,
    ),
    index("lead_issues_campaign_reason_idx").on(
      table.campaignId,
      table.reason,
    ),
  ],
);

/* -------------------------------------------------------------------------- */
/* ai_cache                                                                    */
/* -------------------------------------------------------------------------- */

export const aiCache = pgTable(
  "ai_cache",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    campaignId: uuid("campaign_id").references(() => campaigns.id, {
      onDelete: "set null",
    }),
    stage: text("stage").notNull(),
    promptHash: text("prompt_hash").notNull(),
    inputKey: text("input_key").notNull(),
    inputHash: text("input_hash").notNull(),
    model: text("model").notNull(),

    fit: text("fit").notNull(),
    confidence: real("confidence"),
    reason: text("reason"),
    rawResponse: jsonb("raw_response").$type<Record<string, unknown>>(),

    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    // The payload hash is part of the key: the same company/title key can carry
    // different data across campaigns, and that must not reuse a stale result.
    uniqueIndex("ai_cache_stage_prompt_key_hash_uq").on(
      table.stage,
      table.promptHash,
      table.inputKey,
      table.inputHash,
    ),
    index("ai_cache_stage_prompt_idx").on(table.stage, table.promptHash),
  ],
);

/* -------------------------------------------------------------------------- */
/* jobs                                                                        */
/* -------------------------------------------------------------------------- */

export const jobs = pgTable(
  "jobs",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    campaignId: uuid("campaign_id")
      .notNull()
      .references(() => campaigns.id, { onDelete: "cascade" }),
    stage: campaignStageEnum("stage").notNull().default("import"),
    status: jobStatusEnum("status").notNull().default("queued"),

    attempts: integer("attempts").notNull().default(0),
    maxAttempts: integer("max_attempts").notNull().default(5),

    // Resume checkpoint for the import stage.
    lastProcessedRow: integer("last_processed_row"),

    lockedAt: timestamp("locked_at", { withTimezone: true }),
    lockedBy: text("locked_by"),
    runAfter: timestamp("run_after", { withTimezone: true })
      .notNull()
      .defaultNow(),

    lastError: text("last_error"),

    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (table) => [
    // At most one active job per campaign. The predicate uses the physical
    // column name so PostgreSQL accepts it in a partial index.
    uniqueIndex("jobs_active_campaign_uq")
      .on(table.campaignId)
      .where(sql`status in ('queued', 'running', 'paused')`),
    index("jobs_status_run_after_idx").on(table.status, table.runAfter),
  ],
);

/* -------------------------------------------------------------------------- */
/* processing_events                                                           */
/* -------------------------------------------------------------------------- */

export const processingEvents = pgTable(
  "processing_events",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    campaignId: uuid("campaign_id")
      .notNull()
      .references(() => campaigns.id, { onDelete: "cascade" }),
    stage: campaignStageEnum("stage"),
    level: text("level").notNull().default("info"),
    message: text("message").notNull(),
    metadata: jsonb("metadata").$type<Record<string, unknown>>(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    index("processing_events_campaign_created_idx").on(
      table.campaignId,
      table.createdAt,
    ),
  ],
);

/* -------------------------------------------------------------------------- */
/* Inferred types                                                              */
/* -------------------------------------------------------------------------- */

export type Campaign = typeof campaigns.$inferSelect;
export type NewCampaign = typeof campaigns.$inferInsert;
export type CampaignFile = typeof campaignFiles.$inferSelect;
export type NewCampaignFile = typeof campaignFiles.$inferInsert;
export type Lead = typeof leads.$inferSelect;
export type NewLead = typeof leads.$inferInsert;
export type CampaignCompany = typeof campaignCompanies.$inferSelect;
export type NewCampaignCompany = typeof campaignCompanies.$inferInsert;
export type CampaignTitle = typeof campaignTitles.$inferSelect;
export type NewCampaignTitle = typeof campaignTitles.$inferInsert;
export type LeadIssue = typeof leadIssues.$inferSelect;
export type NewLeadIssue = typeof leadIssues.$inferInsert;
export type AiCacheEntry = typeof aiCache.$inferSelect;
export type NewAiCacheEntry = typeof aiCache.$inferInsert;
export type Job = typeof jobs.$inferSelect;
export type NewJob = typeof jobs.$inferInsert;
export type ProcessingEvent = typeof processingEvents.$inferSelect;
export type NewProcessingEvent = typeof processingEvents.$inferInsert;
