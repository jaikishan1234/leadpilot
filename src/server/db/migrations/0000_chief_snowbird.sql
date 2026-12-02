CREATE TYPE "public"."campaign_file_kind" AS ENUM('csv', 'icp');--> statement-breakpoint
CREATE TYPE "public"."campaign_stage" AS ENUM('import', 'clean', 'company_fit', 'title_fit', 'post_fit', 'finalize', 'done');--> statement-breakpoint
CREATE TYPE "public"."campaign_status" AS ENUM('draft', 'processing', 'ready', 'queued', 'paused', 'completed', 'failed');--> statement-breakpoint
CREATE TYPE "public"."classification_status" AS ENUM('pending', 'fit', 'no_fit', 'error');--> statement-breakpoint
CREATE TYPE "public"."issue_reason" AS ENUM('blank_email', 'malformed_email', 'duplicate_email', 'parse_error');--> statement-breakpoint
CREATE TYPE "public"."job_status" AS ENUM('queued', 'running', 'paused', 'completed', 'failed');--> statement-breakpoint
CREATE TYPE "public"."lead_status" AS ENUM('imported', 'company_fit', 'company_no_fit', 'title_fit', 'title_no_fit', 'qualified', 'dropped_personal_email', 'dropped_domain_mismatch', 'dropped_domain_unverifiable', 'error');--> statement-breakpoint
CREATE TABLE "ai_cache" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"campaign_id" uuid,
	"stage" text NOT NULL,
	"prompt_hash" text NOT NULL,
	"input_key" text NOT NULL,
	"input_hash" text NOT NULL,
	"model" text NOT NULL,
	"fit" text NOT NULL,
	"confidence" real,
	"reason" text,
	"raw_response" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "campaign_companies" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"campaign_id" uuid NOT NULL,
	"company_key" text NOT NULL,
	"company_name" text,
	"cleaned_company_name" text,
	"company_domain" text,
	"company_website" text,
	"industry" text,
	"industry_tags" text,
	"products_services" text,
	"description" text,
	"employee_count" integer,
	"employee_count_range" text,
	"country" text,
	"state" text,
	"city" text,
	"status" "classification_status" DEFAULT 'pending' NOT NULL,
	"fit" text,
	"confidence" real,
	"reason" text,
	"attempts" integer DEFAULT 0 NOT NULL,
	"last_error" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "campaign_files" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"campaign_id" uuid NOT NULL,
	"kind" "campaign_file_kind" NOT NULL,
	"blob_url" text NOT NULL,
	"pathname" text NOT NULL,
	"file_name" text NOT NULL,
	"mime_type" text NOT NULL,
	"size_bytes" bigint NOT NULL,
	"columns" jsonb,
	"row_count" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "campaign_titles" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"campaign_id" uuid NOT NULL,
	"title_key" text NOT NULL,
	"title" text NOT NULL,
	"status" "classification_status" DEFAULT 'pending' NOT NULL,
	"fit" text,
	"confidence" real,
	"reason" text,
	"attempts" integer DEFAULT 0 NOT NULL,
	"last_error" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "campaigns" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"status" "campaign_status" DEFAULT 'draft' NOT NULL,
	"stage" "campaign_stage" DEFAULT 'import' NOT NULL,
	"target_segment" text,
	"icp_text" text,
	"icp_data" jsonb,
	"icp_warnings" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"company_prompt" text,
	"title_prompt" text,
	"prompt_version" integer DEFAULT 1 NOT NULL,
	"prompt_hash" text,
	"prompts_dirty" boolean DEFAULT false NOT NULL,
	"company_prompt_used" text,
	"title_prompt_used" text,
	"prompt_hash_used" text,
	"llm_model_used" text,
	"total_imported" integer DEFAULT 0 NOT NULL,
	"parse_errors" integer DEFAULT 0 NOT NULL,
	"blank_emails" integer DEFAULT 0 NOT NULL,
	"malformed_emails" integer DEFAULT 0 NOT NULL,
	"duplicate_emails" integer DEFAULT 0 NOT NULL,
	"after_cleaning" integer DEFAULT 0 NOT NULL,
	"companies_scored" integer DEFAULT 0 NOT NULL,
	"company_fit" integer DEFAULT 0 NOT NULL,
	"company_no_fit" integer DEFAULT 0 NOT NULL,
	"titles_scored" integer DEFAULT 0 NOT NULL,
	"title_fit" integer DEFAULT 0 NOT NULL,
	"title_no_fit" integer DEFAULT 0 NOT NULL,
	"personal_email_dropped" integer DEFAULT 0 NOT NULL,
	"domain_mismatch_dropped" integer DEFAULT 0 NOT NULL,
	"ai_errors" integer DEFAULT 0 NOT NULL,
	"final_qualified" integer DEFAULT 0 NOT NULL,
	"last_error" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"started_at" timestamp with time zone,
	"completed_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "jobs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"campaign_id" uuid NOT NULL,
	"stage" "campaign_stage" DEFAULT 'import' NOT NULL,
	"status" "job_status" DEFAULT 'queued' NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"max_attempts" integer DEFAULT 5 NOT NULL,
	"last_processed_row" integer,
	"locked_at" timestamp with time zone,
	"locked_by" text,
	"run_after" timestamp with time zone DEFAULT now() NOT NULL,
	"last_error" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "lead_issues" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"campaign_id" uuid NOT NULL,
	"row_number" integer NOT NULL,
	"reason" "issue_reason" NOT NULL,
	"email" text,
	"message" text,
	"raw_row" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "leads" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"campaign_id" uuid NOT NULL,
	"row_number" integer NOT NULL,
	"email_original" text,
	"email_normalized" text NOT NULL,
	"first_name" text,
	"last_name" text,
	"full_name" text,
	"cleaned_full_name" text,
	"cleaned_first_name" text,
	"cleaned_last_name" text,
	"title" text,
	"title_key" text,
	"seniority" text,
	"department" text,
	"organization" text,
	"company_name" text,
	"cleaned_company_name" text,
	"company_key" text,
	"company_website" text,
	"company_domain" text,
	"company_employee_count_range" text,
	"company_employee_count" integer,
	"company_industry" text,
	"company_industry_tags" text,
	"company_products_services" text,
	"company_description" text,
	"company_seo_description" text,
	"person_country" text,
	"person_state" text,
	"person_city" text,
	"company_country" text,
	"company_state" text,
	"company_city" text,
	"company_annual_revenue" text,
	"company_total_funding" text,
	"company_last_funding_type" text,
	"status" "lead_status" DEFAULT 'imported' NOT NULL,
	"company_fit" text,
	"company_fit_confidence" real,
	"company_fit_reason" text,
	"title_fit" text,
	"title_fit_confidence" real,
	"title_fit_reason" text,
	"domain_match_reason" text,
	"domain_match_score" real,
	"raw_data" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "processing_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"campaign_id" uuid NOT NULL,
	"stage" "campaign_stage",
	"level" text DEFAULT 'info' NOT NULL,
	"message" text NOT NULL,
	"metadata" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "ai_cache" ADD CONSTRAINT "ai_cache_campaign_id_campaigns_id_fk" FOREIGN KEY ("campaign_id") REFERENCES "public"."campaigns"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "campaign_companies" ADD CONSTRAINT "campaign_companies_campaign_id_campaigns_id_fk" FOREIGN KEY ("campaign_id") REFERENCES "public"."campaigns"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "campaign_files" ADD CONSTRAINT "campaign_files_campaign_id_campaigns_id_fk" FOREIGN KEY ("campaign_id") REFERENCES "public"."campaigns"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "campaign_titles" ADD CONSTRAINT "campaign_titles_campaign_id_campaigns_id_fk" FOREIGN KEY ("campaign_id") REFERENCES "public"."campaigns"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "jobs" ADD CONSTRAINT "jobs_campaign_id_campaigns_id_fk" FOREIGN KEY ("campaign_id") REFERENCES "public"."campaigns"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "lead_issues" ADD CONSTRAINT "lead_issues_campaign_id_campaigns_id_fk" FOREIGN KEY ("campaign_id") REFERENCES "public"."campaigns"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "leads" ADD CONSTRAINT "leads_campaign_id_campaigns_id_fk" FOREIGN KEY ("campaign_id") REFERENCES "public"."campaigns"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "processing_events" ADD CONSTRAINT "processing_events_campaign_id_campaigns_id_fk" FOREIGN KEY ("campaign_id") REFERENCES "public"."campaigns"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "ai_cache_stage_prompt_key_hash_uq" ON "ai_cache" USING btree ("stage","prompt_hash","input_key","input_hash");--> statement-breakpoint
CREATE INDEX "ai_cache_stage_prompt_idx" ON "ai_cache" USING btree ("stage","prompt_hash");--> statement-breakpoint
CREATE UNIQUE INDEX "campaign_companies_campaign_key_uq" ON "campaign_companies" USING btree ("campaign_id","company_key");--> statement-breakpoint
CREATE INDEX "campaign_companies_campaign_status_idx" ON "campaign_companies" USING btree ("campaign_id","status");--> statement-breakpoint
CREATE UNIQUE INDEX "campaign_files_campaign_kind_uq" ON "campaign_files" USING btree ("campaign_id","kind");--> statement-breakpoint
CREATE UNIQUE INDEX "campaign_titles_campaign_key_uq" ON "campaign_titles" USING btree ("campaign_id","title_key");--> statement-breakpoint
CREATE INDEX "campaign_titles_campaign_status_idx" ON "campaign_titles" USING btree ("campaign_id","status");--> statement-breakpoint
CREATE INDEX "campaigns_status_idx" ON "campaigns" USING btree ("status");--> statement-breakpoint
CREATE INDEX "campaigns_created_at_idx" ON "campaigns" USING btree ("created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "jobs_active_campaign_uq" ON "jobs" USING btree ("campaign_id") WHERE status in ('queued', 'running', 'paused');--> statement-breakpoint
CREATE INDEX "jobs_status_run_after_idx" ON "jobs" USING btree ("status","run_after");--> statement-breakpoint
CREATE UNIQUE INDEX "lead_issues_campaign_row_reason_uq" ON "lead_issues" USING btree ("campaign_id","row_number","reason");--> statement-breakpoint
CREATE INDEX "lead_issues_campaign_reason_idx" ON "lead_issues" USING btree ("campaign_id","reason");--> statement-breakpoint
CREATE UNIQUE INDEX "leads_campaign_email_uq" ON "leads" USING btree ("campaign_id","email_normalized");--> statement-breakpoint
CREATE INDEX "leads_campaign_status_idx" ON "leads" USING btree ("campaign_id","status");--> statement-breakpoint
CREATE INDEX "leads_campaign_company_key_idx" ON "leads" USING btree ("campaign_id","company_key");--> statement-breakpoint
CREATE INDEX "leads_campaign_title_key_idx" ON "leads" USING btree ("campaign_id","title_key");--> statement-breakpoint
CREATE INDEX "leads_campaign_created_idx" ON "leads" USING btree ("campaign_id","created_at","id");--> statement-breakpoint
CREATE INDEX "processing_events_campaign_created_idx" ON "processing_events" USING btree ("campaign_id","created_at");