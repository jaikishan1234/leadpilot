# LeadPilot - Project Plan

**Status:** Proposal only. No application code has been implemented, no dependencies have been installed, and no existing application files have been modified.

**Date:** 2 December 2026

> **Superseded:** scheduled qualification is implemented with GitHub Actions
> (`.github/workflows/qualification-worker.yml`), not QStash. QStash and
> `CRON_SECRET` references in this plan are historical and are no longer part of
> the implementation.

**Reference files inspected:**
- `reference/Assignment_ Lead List Qualification.pdf`
- `reference/Roister_ICP_v5_market_research_segment.pdf`
- `reference/list building UI Wireframe.png`
- `reference/roister_market_research_mixed.csv`

---

## 0. Inspection Findings

### 0.1 Existing project

| Item | Finding |
| --- | --- |
| Next.js | `16.4.6`, App Router, Node.js runtime by default |
| React | `19.3.0` |
| TypeScript | `^5`, `strict: true`, path alias `@/* -> ./src/*` |
| Tailwind CSS | `4.3.3`, CSS-first setup via `@import "tailwindcss"` and `@theme inline`; no `tailwind.config.*` |
| Tailwind integration | `next.config.ts` uses the `@tailwindcss/turbopack` CSS loader |
| ESLint | ESLint 9 flat config with `eslint-config-next/core-web-vitals` and `/typescript` |
| Existing app files | `src/app/page.tsx` (default Create Next App page), `src/app/layout.tsx`, `src/app/globals.css`, `src/app/favicon.ico` |
| Existing dependencies | Only `next`, `react`, `react-dom`; no database, AI, CSV, PDF, validation, or testing libraries |
| Tests | None configured |
| Node.js | Local `v22.13.0`; Next.js requires `>=20.9.0` |
| Git | Repository initialized; `reference/` is currently untracked |
| README | Default Create Next App README; must be replaced later with the project README |
| `.gitignore` | `.env*` is ignored. It also ignores `.env.example`, which the assignment requires in the repo. We must add `!.env.example` when implementation starts. |
| AGENTS.md | Contains the Next.js 16 agent rules. The relevant Next.js 16 docs were read before planning. |

Important Next.js 16 conventions confirmed from the bundled docs:
- `params` and `searchParams` are Promises in pages and route handlers.
- Route handlers use the Web `Request`/`Response` APIs and `RouteContext<...>` for typed params.
- The Node.js runtime is the default; Edge runtime is deprecated.
- `maxDuration` is a route segment config option.
- `after()` exists, but it is not a durable job queue and should not be used as the primary background-processing mechanism.
- Tailwind v4 is already wired through the Turbopack loader; no Tailwind config file is needed.

### 0.2 Reference files

All four reference files are present. No reference file is missing.

| File | What it contains |
| --- | --- |
| Assignment PDF | 6 pages. Covers inputs, workflow, preprocessing, prompt generation, company fit, title fit, post-fit checks, final list/export, reporting, scalability, stack, deployment, and submission requirements. It also asks for stop/resume and interrupted-job recovery as nice-to-haves. The PDF has a numbering gap: it jumps from section 8 to section 10. This does not block implementation. |
| ICP PDF | 2 pages. Roister ICP v5, segment **Market Research & Consulting Firms**. Contains organization details, company description, best-fit segments, industry/niche/sub-niche, pains, solutions, value proposition, headcount, target locations, primary/secondary buyer titles, and positive/negative/disqualifying signals. |
| Wireframe PNG | Six screens: campaigns dashboard, create campaign/uploads, processing progress, campaign prompts, leads table, and campaign overview. Includes sidebar navigation (`Campaigns`, `Settings`), tabs (`Overview`, `Prompts`, `Files`, `Leads`), filters, pagination, and CSV export. |
| Sample CSV | 337 data rows and 49 columns. Contains deliberate data-quality cases: blank emails, malformed emails, case/whitespace duplicates, personal emails, domain mismatches, company suffixes, and `Dr.` name prefixes. |

### 0.3 Sample CSV profile

The sample was parsed with Python's `csv` module using the actual header row. These are observed facts, not assumptions:

| Metric | Value |
| --- | --- |
| Data rows | 337 |
| Columns | 49 |
| Blank emails | 114 |
| Malformed emails | 6 (`not-an-email`, `a@b`, `not-an-email-2`, `b@b`, `not-an-email-3`, `c@b`) |
| Duplicate emails (after trim/lowercase) | 7 |
| Leads remaining after email preprocessing | 210 |
| Unique company names among accepted leads | 147 |
| Unique titles among accepted leads | 88 |
| Unique company websites among accepted leads | 147 |
| Rows with `Company Website` blank | 0 |
| Rows with `Mobile Phone` populated | 0 |

Column observations that affect the design:

| Column | Observed meaning / use |
| --- | --- |
| `Email` | Contact email. Must be normalized, validated, and deduplicated. |
| `First Name`, `Last Name`, `Full Name` | Person identity. `Full Name` is the best source for name cleaning; fall back to first + last. |
| `Title`, `Seniority`, `Department` | Title-fit inputs. |
| `Organization`, `Company Name`, `Company Name for Emails` | Company identity. Prefer `Company Name`; use `Organization`/`Company Name for Emails` as fallbacks. |
| `Company Website` | Primary source for the company domain and domain matching. All accepted sample rows have one. |
| `Company Employee Count` | A **range** label in the sample (`51-200`, `11-50`, `201-500`, `501-1000`, `1001-5000`, `2-10`). |
| `Company Size` | The **exact numeric headcount** in the sample (`139`, `64`, `46`, etc.). This is counterintuitive and must be handled explicitly. |
| `Company Industry`, `Company Industry Tags`, `Company Product and Services`, `Company Description`, `Company SEO Description` | Company-fit inputs. Long text should be truncated before sending to the LLM. |
| `Company Country`, `Company State`, `Company City` | Company location, used against the ICP target locations. |
| `Country`, `State`, `City` | Person location, useful context but not the primary company-location source. |
| `Company Annual Revenue`, `Company Total Funding`, `Company Last Funding Type` | Optional budget/capacity context for company fit. |
| `Business Status`, `Domain Settings` | Email-verification metadata; useful for display/audit but not qualification. |
| `AI Ark People ID`, `Company AI Ark account ID`, `Last Updated`, etc. | Internal/source metadata; retain in `raw_data` for export/audit. |

The CSV has quoted commas, quoted multi-line descriptions, and a UTF-8 BOM. Parsing must use a real CSV parser, not `split(",")`.

### 0.4 ICP profile

Observed from the ICP PDF:

| Field | Value |
| --- | --- |
| Organization | Roister |
| ICP version | v5 |
| Company | roister Core |
| Domain | roister.ai |
| Segment | Market Research & Consulting Firms |
| Best-fit segments | Market Research & Consulting Firms; SaaS Companies; Cloud Infrastructure & DevOps; E-commerce & Shipping; Franchise-Focused Accounting; Manufacturing And Wholesale; Marketing Agencies |
| Industry / niche / sub-niche | Professional Services / Consulting / Market Research & Consulting |
| Headcount | 51-100, 101-200 |
| Target location | North America, Europe |
| Primary buyer titles | Chief Marketing Officer, Director of Sales |
| Secondary buyer titles | VP of Strategy, Sales Manager |
| Positive signals | Goal to cut costs; expanding sales efforts |
| Negative signals | Growing in-house SDRs; moved to a new platform |
| Disqualifying signals | No budget for tech investments; relies solely on inbound marketing |
| Pains | High SDR costs; inefficient manual lead qualification; low-quality leads |
| Solutions / value proposition | Automates lead generation and 24/7 AI management; cuts SDR costs and improves lead quality/efficiency |

The ICP PDF is a segment-specific sheet. The detailed firmographics and buyer titles apply to **Market Research & Consulting Firms**. The broader best-fit segment list should be included as context, but the campaign should default to the segment detailed in the uploaded ICP. This is an open question for confirmation (section 14).

### 0.5 Wireframe requirements

The wireframe implies these screens and behaviors:

1. **Dashboard - Campaigns:** campaign list with name, lead count, status, created date, and a create button.
2. **Create Campaign:** campaign name, CSV upload (up to ~30,000 rows), ICP PDF upload, cancel/create actions.
3. **Processing:** five-step indicator (`Import`, `Clean`, `Company Fit`, `Title Fit`, `Finalize`), progress percentage, and counters for leads imported, after cleaning, companies scored, and titles scored.
4. **Campaign Detail - Prompts:** editable company-fit and title-fit prompt cards with copy actions.
5. **Campaign Detail - Leads:** filters for company fit, title fit, and status; CSV export; table with email, first name, company, company fit, and title fit; pagination.
6. **Campaign Detail - Overview:** summary cards for total imported, after cleaning, company fit, title fit, personal-email drops, domain-mismatch drops, and final qualified leads; processing breakdown for blank/malformed/duplicate emails, company no-fit, and title no-fit.

### 0.6 Gaps and risks found during inspection

- All four reference files are present. The larger evaluation dataset mentioned in the assignment is **not** provided. We can design for it and test with the sample; load-testing with the real larger file will require it from you.
- The sample CSV contains deliberately messy rows. The exact expected final qualified count cannot be known until the AI prompts are approved and run; preprocessing counts are deterministic (337 -> 210).
- The ICP's broader best-fit segment list conflicts slightly with the segment-specific firmographics. The default plan targets the detailed segment; confirmation is requested.
- `.env.example` is currently ignored by `.gitignore`; this must be fixed during implementation.
- There is no authentication requirement in the assignment. A public deployment will expose lead data. The plan keeps auth out of scope by default but notes an optional password gate.
- The assignment PDF has a numbering gap (no section 9). The user's requirements list and the rest of the PDF cover the missing content.

---

## 1. Project Overview

LeadPilot is a single-tenant web application for creating lead-qualification campaigns, uploading a leads CSV and an ICP PDF, preprocessing the CSV, generating editable AI prompts from the ICP, classifying companies and job titles, applying post-fit data checks, and exporting the final qualified list.

### 1.1 Goals

- Accept the real 49-column lead CSV structure and the real Roister ICP PDF.
- Preprocess thousands of leads efficiently and record every dropped row/error.
- Generate editable company-fit and title-fit prompts from the ICP.
- Use an LLM for company-fit and title-fit classification, with structured, validated output.
- Apply deterministic post-fit checks for personal emails, company domain matching, and name cleaning.
- Persist qualified leads and campaign statistics in PostgreSQL.
- Provide a responsive UI matching the wireframe: campaigns, create, progress, prompts, files, leads, overview.
- Support background processing, progress polling, retries, pause/resume, and recovery from interrupted jobs.
- Avoid unnecessary AI requests through preprocessing, deduplication, batching, and caching.
- Deploy to Vercel with Neon PostgreSQL, Vercel Blob, and a durable job trigger.

### 1.2 Non-goals (v1)

- Sending outbound emails or running sales sequences.
- CRM integrations, billing, teams, roles, or multi-tenancy.
- OCR for scanned/image-only PDFs.
- Real-time WebSockets; progress polling is sufficient.
- A separate long-running worker server; the worker runs as bounded serverless ticks.
- Creating fake production data or a mock AI classifier in the production path.

### 1.3 Key design principles

1. **Preprocess before spending AI tokens.** Email validation and deduplication happen before any LLM call.
2. **Classify unique entities, not rows.** One company is scored once; one normalized title is scored once per campaign/prompt version.
3. **Persist progress and checkpoints.** Every stage is resumable from the database.
4. **Make every batch idempotent.** Re-running a batch must not duplicate leads or AI results.
5. **Keep prompts editable and versioned.** Prompt changes invalidate caches and can trigger a re-run.
6. **Use deterministic rules for deterministic checks.** Email, domain, and name cleaning do not use the LLM.
7. **Stream and batch.** Do not load the whole CSV or all leads into memory.

---

## 2. Proposed Architecture

### 2.1 High-level architecture

```mermaid
flowchart LR
  U[User browser] --> UI[Next.js App Router UI]
  UI --> API[Server Components / Server Actions / Route Handlers]
  API --> DB[(Neon PostgreSQL)]
  API --> BLOB[(Vercel Blob: CSV + PDF)]
  API --> LLM[LLM API]
  API --> Q[QStash]
  Q --> W[Worker: /api/worker/tick]
  W --> DB
  W --> BLOB
  W --> LLM
  UI -->|poll progress| API
```

### 2.2 Runtime and deployment choices

| Concern | Choice | Reason |
| --- | --- | --- |
| Web framework | Next.js 16.4.6 App Router | Already initialized; server components, server actions, and route handlers cover the app. |
| Language | TypeScript strict | Already configured; keeps the pipeline and API contracts safe. |
| Database | Neon PostgreSQL | Required by the assignment; serverless-friendly. |
| ORM | **Drizzle ORM** | Recommended. SQL-first, lightweight, no Rust engine, fast serverless cold starts, good bulk insert/upsert support, partial indexes, and first-class Neon support. |
| DB driver | `@neondatabase/serverless` with the `neon-serverless` Pool | Supports transactions and `FOR UPDATE SKIP LOCKED`-style job claiming, which the worker needs. Use `DATABASE_URL_UNPOOLED` for migrations. |
| File storage | Vercel Blob | Avoids Vercel's request body limit; CSV/PDF files stay out of PostgreSQL; server can stream CSV from a blob URL. |
| LLM | **Google Gemini** behind a small provider interface | Gemini's OpenAI-compatible endpoint (`https://generativelanguage.googleapis.com/v1beta/openai/`) called with server-side `fetch`. Model configurable with `LLM_MODEL` (default `gemini-3.5-flash-lite`; `gemini-3.8-flash` is the benchmark alternative). Structured JSON output and Zod validation. |
| Background processing | Database-backed job queue + QStash-triggered worker ticks | Durable delivery/retries from QStash, checkpoints in PostgreSQL, no long-running server. Client polling is a local-development fallback. |
| UI styling | Tailwind CSS 4 (existing) | Matches the existing setup and the wireframe's simple, clean layout. |
| Progress | Polling every 1.5-2 seconds | Simple, reliable, and sufficient for a 5-step pipeline. No WebSocket infrastructure. |

### 2.3 Why Drizzle over Prisma

| Criterion | Drizzle | Prisma |
| --- | --- | --- |
| Serverless cold start | Very small runtime, no query engine binary | Heavier runtime/driver-adapter setup |
| Bulk inserts/upserts | Direct, SQL-like, easy chunking and `ON CONFLICT` | Possible, but less direct for this workload |
| Partial indexes / raw SQL | First-class | Possible, but more abstraction |
| Migrations | `drizzle-kit generate` + `drizzle-kit migrate` | Mature, but a heavier toolchain |
| Learning/maintenance cost | Low for a SQL-comfortable team | Excellent DX, but more moving parts |

**Recommendation: Drizzle.** It fits the batch-heavy, serverless, PostgreSQL workload and keeps the data layer transparent.

### 2.4 Why a database-backed queue plus QStash

Vercel functions are short-lived. A single request cannot reliably process thousands of leads and LLM calls. The plan is:

- A `jobs` row stores the campaign, stage, attempts, lease, and checkpoint.
- A worker route (`/api/worker/tick`) claims one runnable job, processes a bounded time slice, persists progress, and exits.
- QStash publishes the next tick with retries. If QStash is unavailable, the UI polling endpoint can trigger a tick in development, and a Vercel Cron recovery route can requeue stale jobs.
- A lease (`locked_at`) makes crashed workers recoverable. A stale lease can be reclaimed.
- Pause/resume simply changes the campaign/job state; the next tick continues from the database checkpoint.

This avoids the complexity of Inngest/Trigger.dev while still providing durable background processing. If you prefer no extra vendor, the fallback is client-triggered ticks plus Vercel Cron; the same worker code is reused.

### 2.5 Two-phase processing flow

To make editable prompts meaningful and avoid wasting AI calls, the pipeline has two phases:

1. **Preprocessing (automatic after campaign creation):**
   - Upload CSV/PDF.
   - Extract ICP and generate initial prompts.
   - Import and clean the CSV.
   - Upsert unique companies and titles.
   - Campaign becomes `ready` for qualification.

2. **Qualification (explicit user action):**
   - User reviews/edits prompts on the Prompts tab.
   - User clicks **Run qualification**.
   - Company fit -> title fit -> post-fit checks -> finalize.
   - Campaign becomes `completed`.

This matches the assignment workflow (prompts generated before company fit) and the wireframe's Prompts tab. If you prefer a single "Create Campaign and run everything" button, that can be added later without changing the pipeline.

### 2.6 Campaign state machine

| State | Meaning |
| --- | --- |
| `draft` | Campaign created; files or prompts missing. |
| `processing` | A job is actively importing/cleaning or qualifying. |
| `ready` | Preprocessing complete; prompts available; waiting for the user to run qualification. |
| `queued` | Qualification is queued but no worker tick has started. |
| `paused` | Processing stopped by the user; resumable from the last checkpoint. |
| `completed` | Qualification finished; final list available. |
| `failed` | A fatal error stopped the job; retry is available. |

Stages: `import` -> `clean` -> `company_fit` -> `title_fit` -> `post_fit` -> `finalize` -> `done`.

The UI maps `post_fit` + `finalize` to the wireframe's **Finalize** step.

---

## 3. Recommended Dependencies

Do not install these yet. This is the proposed dependency set.

### 3.1 Runtime dependencies

| Package | Purpose | Notes |
| --- | --- | --- |
| `drizzle-orm` | ORM and query builder | SQL-first; typed schema and bulk operations. |
| `@neondatabase/serverless` | Neon serverless driver | Use the `neon-serverless` Pool for transactions and worker job claiming. |
| `drizzle-kit` (dev) | Schema generation and migrations | Generate SQL migrations and run them against Neon. |
| `zod` | Runtime validation | API bodies, CSV row validation, ICP schema, LLM response validation. |
| `csv-parse` | Streaming CSV parser | Handles quoted commas, multiline fields, BOM, and parse-error recovery. |
| `csv-stringify` | CSV export | Streams qualified leads to the export response. |
| `unpdf` | PDF text extraction | Serverless-friendly PDF.js wrapper; no native binaries. |
| `openai` | LLM client | Points at Gemini's OpenAI-compatible endpoint; configurable base URL and model. |
| `@vercel/blob` | CSV/PDF storage | Client uploads and server-side streaming/download. |
| `@upstash/qstash` | Durable worker trigger | Publish worker ticks and verify QStash signatures. |
| `tldts` | Registrable-domain parsing | Correctly handles `.co.uk`, `.com.au`, etc. |
| `lucide-react` | Icons | Matches the wireframe's simple iconography. |
| `clsx` | Conditional class names | Small utility; no UI framework needed. |

### 3.2 Development dependencies

| Package | Purpose |
| --- | --- |
| `vitest` | Unit tests for pure preprocessing, cleaning, domain, ICP, and prompt logic. |
| `@vitest/coverage-v8` (optional) | Coverage reporting. |
| `tsx` | Run TypeScript scripts for local migration/seed/load checks. |
| `@types/node`, `@types/react`, `@types/react-dom` | Already present. |

### 3.3 Not recommended for v1

- A component library (shadcn/Radix/MUI): the wireframe is simple; native Tailwind components are enough.
- TanStack Query/SWR: server components + a small polling hook are sufficient.
- TanStack Table: a server-rendered table with URL filters and pagination is simpler.
- Inngest/Trigger.dev: QStash + a DB queue is enough; adding another workflow vendor is unnecessary.
- `pdf-parse`: known serverless bundling issues; `unpdf` is a better fit.
- `papaparse` on the server: `csv-parse` streams better; Papa Parse can be used client-side later if needed.

---

## 4. Database Schema

The schema is designed around unique entities (companies, titles) and resumable jobs. All tables use UUID primary keys and timezone-aware timestamps.

### 4.1 Entity relationship overview

```mermaid
erDiagram
  campaigns ||--o{ campaign_files : has
  campaigns ||--o{ leads : contains
  campaigns ||--o{ campaign_companies : aggregates
  campaigns ||--o{ campaign_titles : aggregates
  campaigns ||--o{ lead_issues : records
  campaigns ||--o{ jobs : runs
  campaigns ||--o{ processing_events : logs
  campaigns ||--o{ ai_cache : uses
  campaigns ||--o{ leads : exports
```

### 4.2 Tables

#### `campaigns`

| Column | Type | Notes |
| --- | --- | --- |
| `id` | uuid PK | `gen_random_uuid()` |
| `name` | text not null | Campaign name. |
| `status` | enum/text | `draft`, `processing`, `ready`, `queued`, `paused`, `completed`, `failed`. |
| `stage` | enum/text | `import`, `clean`, `company_fit`, `title_fit`, `post_fit`, `finalize`, `done`. |
| `target_segment` | text | Defaults to the segment parsed from the ICP (e.g., Market Research & Consulting Firms). |
| `icp_text` | text | Extracted PDF text. |
| `icp_data` | jsonb | Structured ICP fields. |
| `icp_warnings` | jsonb | Missing/ambiguous ICP fields. |
| `company_prompt` | text | Editable company-fit prompt. |
| `title_prompt` | text | Editable title-fit prompt. |
| `prompt_version` | integer | Starts at 1; increments on prompt edits. |
| `prompt_hash` | text | Hash of effective prompts + model + schema version; used by the AI cache. |
| `prompts_dirty` | boolean | True when prompts changed after a completed run. |
| `company_prompt_used`, `title_prompt_used` | text | Snapshot of the prompts that produced the current results; written when qualification starts. |
| `prompt_hash_used` | text | Hash of the prompt/model snapshot used for the current results. |
| `llm_model_used` | text | Model identifier used for the current results. |
| `total_imported` | integer | All parsed data rows. |
| `parse_errors` | integer | Rows that could not be parsed. |
| `blank_emails` | integer | Rows dropped for blank email. |
| `malformed_emails` | integer | Rows dropped for invalid email. |
| `duplicate_emails` | integer | Rows dropped for duplicate email. |
| `after_cleaning` | integer | Accepted leads after preprocessing. |
| `companies_scored` | integer | Unique companies processed. |
| `company_fit` | integer | Leads that passed company fit. |
| `company_no_fit` | integer | Leads dropped at company fit. |
| `titles_scored` | integer | Unique titles processed. |
| `title_fit` | integer | Leads that passed title fit. |
| `title_no_fit` | integer | Leads dropped at title fit. |
| `personal_email_dropped` | integer | Leads dropped for personal email. |
| `domain_mismatch_dropped` | integer | Leads dropped for domain mismatch/unverifiable. |
| `ai_errors` | integer | Leads/entities left in an error state after retries. |
| `final_qualified` | integer | Final qualified leads. |
| `last_error` | text | Last fatal/user-visible error. |
| `created_at`, `updated_at`, `started_at`, `completed_at` | timestamptz | Lifecycle timestamps. |

Indexes: `status`, `created_at`.

#### `campaign_files`

| Column | Type | Notes |
| --- | --- | --- |
| `id` | uuid PK | |
| `campaign_id` | uuid FK -> campaigns | `ON DELETE CASCADE` |
| `kind` | text | `csv` or `icp` |
| `blob_url` | text | Vercel Blob URL (or local dev URL). |
| `pathname` | text | Blob pathname. |
| `file_name` | text | Original file name. |
| `mime_type` | text | `text/csv`, `application/pdf`. |
| `size_bytes` | bigint | File size. |
| `columns` | jsonb | CSV only: original header names in exact file order (`string[]`). |
| `row_count` | integer | CSV only: number of data rows parsed. |
| `created_at` | timestamptz | |

Unique index: `(campaign_id, kind)` - one active CSV and one active ICP per campaign; a re-upload replaces the previous row.

#### `leads`

Only accepted leads are stored here. Dropped rows go to `lead_issues`. The full original row is preserved in `raw_data` for export/audit.

| Column | Type | Notes |
| --- | --- | --- |
| `id` | uuid PK | |
| `campaign_id` | uuid FK -> campaigns | `ON DELETE CASCADE` |
| `row_number` | integer | CSV line number (1-based, including header). |
| `email_original` | text | Original value. |
| `email_normalized` | text not null | Trimmed/lowercased email. |
| `first_name`, `last_name`, `full_name` | text | Original person fields. |
| `cleaned_full_name`, `cleaned_first_name`, `cleaned_last_name` | text | Deterministic cleaned names. |
| `title` | text | Original title. |
| `title_key` | text | Normalized title key for dedupe. |
| `seniority`, `department` | text | Optional title-fit context. |
| `organization` | text | Original organization. |
| `company_name` | text | Original company name. |
| `cleaned_company_name` | text | Deterministic cleaned company name. |
| `company_key` | text | Domain-based or cleaned-name-based dedupe key. |
| `company_website` | text | Original website. |
| `company_domain` | text | Registrable domain extracted from website. |
| `company_employee_count_range` | text | From `Company Employee Count` (range). |
| `company_employee_count` | integer | From `Company Size` (exact headcount in the sample). |
| `company_industry` | text | Company fit input. |
| `company_industry_tags` | text | Company fit input. |
| `company_products_services` | text | Company fit input. |
| `company_description` | text | Company fit input. |
| `company_seo_description` | text | Company fit input. |
| `person_country`, `person_state`, `person_city` | text | Person location context. |
| `company_country`, `company_state`, `company_city` | text | Company location. |
| `company_annual_revenue` | text | Optional budget context. |
| `company_total_funding` | text | Optional budget context. |
| `company_last_funding_type` | text | Optional budget context. |
| `status` | enum/text | `imported`, `company_fit`, `company_no_fit`, `title_fit`, `title_no_fit`, `qualified`, `dropped_personal_email`, `dropped_domain_mismatch`, `error`. |
| `company_fit` | text | `fit` / `no_fit` / null. |
| `company_fit_confidence` | numeric | 0-1. |
| `company_fit_reason` | text | AI reason. |
| `title_fit` | text | `fit` / `no_fit` / null. |
| `title_fit_confidence` | numeric | 0-1. |
| `title_fit_reason` | text | AI reason. |
| `raw_data` | jsonb | Full original CSV row. |
| `created_at`, `updated_at` | timestamptz | |

Constraints:
- `UNIQUE (campaign_id, email_normalized)` - safety net for duplicates.
- `INDEX (campaign_id, status)` - stage queries and counts.
- `INDEX (campaign_id, company_key)` - company-fit batch queries.
- `INDEX (campaign_id, title_key)` - title-fit batch queries.
- `INDEX (campaign_id, created_at, id)` - stable pagination.

#### `campaign_companies`

Unique companies per campaign. This is what makes "companies scored" and AI deduplication efficient.

| Column | Type | Notes |
| --- | --- | --- |
| `id` | uuid PK | |
| `campaign_id` | uuid FK | |
| `company_key` | text | Domain or cleaned-name key. |
| `company_name` | text | Representative original name. |
| `cleaned_company_name` | text | Cleaned name. |
| `company_domain` | text | Registrable domain. |
| `company_website` | text | Website. |
| `industry`, `industry_tags`, `products_services`, `description` | text | Representative company data (truncated where appropriate). |
| `employee_count` | integer | Exact headcount, if available. |
| `employee_count_range` | text | Range label. |
| `country`, `state`, `city` | text | Company location. |
| `status` | text | `pending`, `fit`, `no_fit`, `error`. |
| `fit`, `confidence`, `reason` | text/numeric/text | AI result. |
| `attempts` | integer | Retry count. |
| `last_error` | text | Last error. |
| `updated_at` | timestamptz | |

Constraint: `UNIQUE (campaign_id, company_key)`. Index: `(campaign_id, status)`.

#### `campaign_titles`

Unique normalized titles per campaign.

| Column | Type | Notes |
| --- | --- | --- |
| `id` | uuid PK | |
| `campaign_id` | uuid FK | |
| `title_key` | text | Normalized title. |
| `title` | text | Representative original title. |
| `status` | text | `pending`, `fit`, `no_fit`, `error`. |
| `fit`, `confidence`, `reason` | text/numeric/text | AI result. |
| `attempts` | integer | Retry count. |
| `last_error` | text | Last error. |
| `updated_at` | timestamptz | |

Constraint: `UNIQUE (campaign_id, title_key)`. Index: `(campaign_id, status)`.

#### `lead_issues`

Dropped rows and parse errors, so the app can report and audit them.

| Column | Type | Notes |
| --- | --- | --- |
| `id` | uuid PK | |
| `campaign_id` | uuid FK | |
| `row_number` | integer not null | 1-based data row index in the source file. |
| `reason` | text | `blank_email`, `malformed_email`, `duplicate_email`, `parse_error`. |
| `email` | text | Original email, if available. |
| `message` | text | Parser/validation message. |
| `raw_row` | jsonb | Minimal original row or parse context. |
| `created_at` | timestamptz | |

Unique index: `(campaign_id, row_number, reason)` - makes inserts idempotent across retries (`ON CONFLICT DO NOTHING`). Index: `(campaign_id, reason)`.

#### `ai_cache`

Cross-campaign and cross-run cache of LLM classifications. The prompt hash includes the effective prompt, model, schema version, and ICP hash, so a changed prompt never reuses stale results.

| Column | Type | Notes |
| --- | --- | --- |
| `id` | uuid PK | |
| `campaign_id` | uuid FK | The campaign that first produced the cache entry (for audit). |
| `stage` | text | `company_fit` or `title_fit`. |
| `prompt_hash` | text | Hash of effective prompt + model + schema version. |
| `input_key` | text | Company key or title key. |
| `input_hash` | text | Hash of the exact input payload. |
| `model` | text | Model identifier. |
| `fit` | text | `fit` / `no_fit`. |
| `confidence` | numeric | 0-1. |
| `reason` | text | AI reason. |
| `raw_response` | jsonb | Raw model response for audit. |
| `created_at` | timestamptz | |

Constraint: `UNIQUE (stage, prompt_hash, input_key, input_hash)`. Index: `(stage, prompt_hash)`. The payload hash is part of the key so the same company/title key with different data cannot reuse a stale result.

#### `jobs`

One active job per campaign at a time. Jobs are claimed with a lease so crashed workers are recoverable.

| Column | Type | Notes |
| --- | --- | --- |
| `id` | uuid PK | |
| `campaign_id` | uuid FK | |
| `stage` | text | Current stage. |
| `status` | text | `queued`, `running`, `paused`, `completed`, `failed`. |
| `attempts` | integer | Retry count. |
| `max_attempts` | integer | Default 5. |
| `locked_at` | timestamptz | Lease timestamp. |
| `locked_by` | text | Worker invocation ID. |
| `run_after` | timestamptz | Backoff scheduling. |
| `last_error` | text | Last error. |
| `created_at`, `updated_at` | timestamptz | |

Constraint: partial unique index on `campaign_id` where `status IN ('queued', 'running', 'paused')`; one active job per campaign. Index: `(status, run_after)`.

#### `processing_events`

User-visible and diagnostic log.

| Column | Type | Notes |
| --- | --- | --- |
| `id` | uuid PK | |
| `campaign_id` | uuid FK | |
| `stage` | text | |
| `level` | text | `info`, `warn`, `error`. |
| `message` | text | |
| `metadata` | jsonb | Counts, batch IDs, retry info. |
| `created_at` | timestamptz | |

Index: `(campaign_id, created_at)`. Retention can be capped later.

### 4.3 Enum strategy

Use PostgreSQL enums for stable states (`campaign_status`, `campaign_stage`, `lead_status`, `job_status`, `issue_reason`) or text columns with application-level Zod validation. Recommendation: `pgEnum` for the stable states and `text` for `fit`/`no_fit`/`error` where future values are more likely. This keeps the schema readable without over-constraining.

### 4.4 Stats consistency

Campaign counters are updated incrementally during processing for responsive progress. At `finalize`, the worker recomputes the authoritative counts from `leads` and `lead_issues` in one pass and writes them to `campaigns`. This makes interrupted/retried runs self-healing.

---

## 5. Folder Structure

```text
src/
  app/
    (dashboard)/
      layout.tsx                 # Sidebar + page shell
      campaigns/
        page.tsx                 # Campaigns dashboard
        new/
          page.tsx               # Create campaign + uploads
        [id]/
          layout.tsx             # Campaign header + tabs
          page.tsx               # Overview
          prompts/
            page.tsx             # Editable company/title prompts
          files/
            page.tsx             # Uploaded files, ICP summary, issues
          leads/
            page.tsx             # Leads table, filters, export
      settings/
        page.tsx                 # Real diagnostics/settings (no fake toggles)
    api/
      campaigns/
        route.ts                 # GET list, POST create
        [id]/
          route.ts               # GET detail, PATCH, DELETE
          files/route.ts         # Attach/verify uploaded file
          upload/route.ts        # Vercel Blob client-upload handler
          process/route.ts       # Start preprocessing or qualification
          pause/route.ts
          resume/route.ts
          retry/route.ts
          progress/route.ts      # Polling payload
          issues/route.ts        # Dropped rows / parse errors
          leads/
            route.ts             # Paginated/filtered leads
            export/route.ts      # Streamed CSV export
      worker/
        tick/route.ts            # Internal worker; secret/QStash protected
      cron/
        recover/route.ts         # Requeue stale jobs; secret protected
      health/route.ts            # DB/Blob/LLM/queue health
    layout.tsx                   # html/body, fonts, metadata
    page.tsx                     # Redirect to /campaigns
    globals.css                  # Tailwind import + theme tokens
  components/
    layout/
      sidebar.tsx
      page-header.tsx
    campaigns/
      campaign-table.tsx
      campaign-status-badge.tsx
      create-campaign-form.tsx
      upload-dropzone.tsx
      processing-steps.tsx
      progress-poller.tsx
      stats-cards.tsx
      processing-breakdown.tsx
      prompt-editor.tsx
      copy-button.tsx
    leads/
      leads-filters.tsx
      leads-table.tsx
      pagination.tsx
      export-button.tsx
    ui/
      button.tsx
      card.tsx
      input.tsx
      select.tsx
      textarea.tsx
      badge.tsx
      alert.tsx
      empty-state.tsx
      spinner.tsx
  server/
    db/
      client.ts                  # Drizzle + Neon pool
      schema.ts                  # Tables, enums, relations, indexes
      migrations/                # drizzle-kit output
      queries/
        campaigns.ts
        leads.ts
        jobs.ts
        stats.ts
    ai/
      provider.ts                # LLM provider interface + Gemini implementation
      schemas.ts                 # Zod schemas + JSON schema for structured output
      company-fit.ts             # Company batch classification
      title-fit.ts               # Title batch classification
      prompts.ts                 # Prompt templates/builders
      cache.ts                   # ai_cache read/write
    csv/
      parser.ts                  # Streaming csv-parse wrapper + header validation
      import.ts                  # Import/clean orchestration + checkpoints
      export.ts                  # Streamed CSV export
      columns.ts                 # Actual column names/mapping
    icp/
      extract.ts                 # unpdf text extraction
      parse.ts                   # Deterministic heading parser + LLM fallback
      prompt-builder.ts          # Build editable prompts from ICP data
    cleaning/
      email.ts
      person-name.ts
      company-name.ts
      domain.ts
      title.ts
    jobs/
      queue.ts                   # Claim/enqueue/complete/pause/resume
      worker.ts                  # Time-budgeted tick loop
      stages.ts                  # Stage implementations
      progress.ts                # Progress computation
      recover.ts                 # Stale job recovery
    storage/
      blob.ts                    # Vercel Blob adapter + local dev fallback
    validation/
      campaign.ts
      leads.ts
      upload.ts
  lib/
    env.ts                       # Validated environment variables
    types.ts                     # Shared app types
    utils.ts                     # Small pure helpers
  tests/
    fixtures/                    # Small, clearly-labeled edge-case fixtures only
    unit/
      email.test.ts
      person-name.test.ts
      company-name.test.ts
      domain.test.ts
      csv-import.test.ts
      icp-parse.test.ts
      prompt-builder.test.ts
      progress.test.ts
```

Server-only modules (`db`, `ai`, `csv`, `icp`, `jobs`, `storage`) should import `server-only` to prevent accidental client bundling.

---

## 6. API Endpoint Design

### 6.1 Conventions

- Use Server Components for reads and Server Actions for simple form mutations.
- Use Route Handlers for uploads, polling, streaming export, worker ticks, and health checks.
- All request bodies and query parameters are validated with Zod.
- Error shape: `{ "error": { "code": "string", "message": "string", "details": unknown } }`.
- Pagination: `page` (1-based), `pageSize` (default 50, max 100), `total`, `totalPages`.
- Dates are ISO-8601 UTC strings.
- Worker and cron routes require a shared secret; QStash requests are signature-verified.
- No user authentication in v1 (per assignment); an optional shared password gate can be added later.

### 6.2 Endpoints

| Method | Path | Purpose | Protection |
| --- | --- | --- | --- |
| `GET` | `/api/campaigns` | List campaigns with stats. | None |
| `POST` | `/api/campaigns` | Create a draft campaign. | None |
| `GET` | `/api/campaigns/[id]` | Campaign detail, files, ICP, prompts, stats. | None |
| `PATCH` | `/api/campaigns/[id]` | Rename campaign or update prompts. | None |
| `DELETE` | `/api/campaigns/[id]` | Delete campaign, leads, issues, jobs, and blobs. | None |
| `POST` | `/api/campaigns/[id]/files` | Attach/verify an uploaded blob as CSV or ICP. | None |
| `POST` | `/api/campaigns/[id]/upload` | Vercel Blob client-upload handler. | None |
| `POST` | `/api/campaigns/[id]/process` | Start preprocessing or qualification. | None |
| `POST` | `/api/campaigns/[id]/pause` | Pause the active job. | None |
| `POST` | `/api/campaigns/[id]/resume` | Resume a paused job. | None |
| `POST` | `/api/campaigns/[id]/retry` | Retry a failed stage/job. | None |
| `GET` | `/api/campaigns/[id]/progress` | Poll status, stage, stats, step states, recent errors. | None |
| `GET` | `/api/campaigns/[id]/leads` | Paginated/filtered leads. | None |
| `GET` | `/api/campaigns/[id]/leads/export` | Streamed CSV export. | None |
| `GET` | `/api/campaigns/[id]/issues` | Paginated dropped/parse-error rows. | None |
| `POST` | `/api/worker/tick` | Process one bounded job tick. | `WORKER_SECRET` or QStash signature |
| `GET` | `/api/cron/recover` | Requeue stale jobs and optionally tick. | `CRON_SECRET` |
| `GET` | `/api/health` | DB/Blob/LLM/queue health. | None |

### 6.3 Key payloads

**Create campaign**
```json
{ "name": "Honeybadger - Tech Companies" }
```

**Attach file**
```json
{
  "kind": "csv",
  "blobUrl": "https://...",
  "pathname": "campaigns/.../leads.csv",
  "fileName": "roister_market_research_mixed.csv",
  "mimeType": "text/csv",
  "sizeBytes": 658194
}
```

**Progress response**
```json
{
  "campaign": {
    "id": "...",
    "name": "...",
    "status": "processing",
    "stage": "company_fit",
    "progress": 62,
    "stats": {
      "totalImported": 337,
      "afterCleaning": 210,
      "companiesScored": 0,
      "titlesScored": 0,
      "companyFit": 0,
      "titleFit": 0,
      "finalQualified": 0
    },
    "lastError": null
  },
  "steps": [
    { "key": "import", "label": "Import", "state": "done" },
    { "key": "clean", "label": "Clean", "state": "done" },
    { "key": "company_fit", "label": "Company Fit", "state": "active" },
    { "key": "title_fit", "label": "Title Fit", "state": "pending" },
    { "key": "finalize", "label": "Finalize", "state": "pending" }
  ]
}
```

**Leads query**
```text
GET /api/campaigns/[id]/leads?companyFit=fit&titleFit=fit&status=qualified&page=1&pageSize=50&q=acme
```

**Export**
```text
GET /api/campaigns/[id]/leads/export?status=qualified
Content-Type: text/csv; charset=utf-8
Content-Disposition: attachment; filename="campaign-name-qualified.csv"
```

### 6.4 Server Actions

Use Server Actions for:
- `createCampaign(name)`
- `renameCampaign(id, name)`
- `savePrompts(id, companyPrompt, titlePrompt)`
- `resetPrompts(id)` (regenerate from ICP)
- `deleteCampaign(id)`
- `startQualification(id)` / `pauseCampaign(id)` / `resumeCampaign(id)`

Server Actions call the same server-side service functions as the Route Handlers; they are not a second implementation.

### 6.5 Worker endpoint contract

`POST /api/worker/tick`:
- Verify `WORKER_SECRET` or QStash signature.
- Claim one runnable job (or a specified `campaignId` for local/dev).
- Process until the time budget is exhausted or the stage completes.
- Persist stats/checkpoint.
- If more work remains, publish the next tick via QStash (or return `hasMore: true` for the client-triggered fallback).
- Return `{ processed, hasMore, campaignId, stage }`.

The endpoint must be idempotent: re-running it after a crash must not duplicate leads or AI results.

---

## 7. CSV Processing Pipeline

### 7.1 Upload

- Accept `.csv` and `.pdf` only.
- Validate extension, MIME type, and size on the client and server.
- CSV files larger than the Vercel request limit use **client-side direct upload to Vercel Blob**:
  1. Client requests an upload token from `/api/campaigns/[id]/upload`.
  2. Client uploads directly to Vercel Blob with progress.
  3. Client posts the blob URL/pathname/metadata to `/api/campaigns/[id]/files`.
  4. Server calls `head()` to verify the blob and stores the file record.
- For local development without a Blob token, use a small local storage adapter under a git-ignored `.data/uploads` directory. Production always uses Blob.
- Never store the CSV/PDF bytes in PostgreSQL.

### 7.2 Parse

- Stream the CSV from the blob URL (or local file) with `csv-parse`.
- Options: BOM handling, header row, quoted fields, multiline fields, relaxed trailing empty lines.
- Validate the header:
  - Required columns: `Email`, `Full Name` (or `First Name` + `Last Name`), `Title`, `Company Name`, `Company Website`.
  - Recommended columns: `First Name`, `Last Name`, `Organization`, `Company Name for Emails`, `Company Employee Count`, `Company Size`, `Company Industry`, `Company Industry Tags`, `Company Product and Services`, `Company Description`, `Company Country`, `Country`, `Seniority`, `Department`.
  - If required columns are missing or duplicated, fail the campaign with a clear error before importing.
- Record parse errors per row and continue:
  - Wrong column count.
  - Invalid quoting.
  - Invalid UTF-8 replacement.
  - Empty row with no usable data.
- Store the CSV line number for every issue. Do not abort the whole file for a bad row.

### 7.3 Email preprocessing

Order matters:

1. **Blank email:** trimmed value is empty -> `lead_issues` reason `blank_email`; increment `blank_emails`; skip.
2. **Malformed email:** fails practical email validation -> `lead_issues` reason `malformed_email`; increment `malformed_emails`; skip.
3. **Normalize:** trim, lowercase, remove surrounding whitespace/angle brackets. Do not alter the local part beyond trimming.
4. **Duplicate:** if the normalized email already exists in this campaign (in-memory set seeded from the DB on resume, plus the DB unique constraint as a safety net) -> `lead_issues` reason `duplicate_email`; increment `duplicate_emails`; skip.
5. **Accept:** insert into `leads` with normalized fields, cleaned names, `company_key`, `title_key`, and `raw_data`.

Email validation rules:
- Exactly one `@`.
- Non-empty local part and domain.
- Domain contains at least one dot and a valid TLD-like suffix.
- No whitespace.
- Reasonable length limits.
- Reject the sample's `not-an-email`, `a@b`, `b@b`, `c@b`.
- Do not use a full RFC 5322 parser; practical validation is sufficient and more predictable.

### 7.4 Name cleaning

Name cleaning is deterministic and runs during import for display/export. The post-fit stage enforces the cleaned values on the final list.

**Person names**
- Prefer `Full Name`; fall back to `First Name + Last Name`.
- Normalize Unicode, remove emoji/symbols/control characters, collapse whitespace.
- Remove a leading prefix from: `Dr`, `Prof`, `Professor`, `Mr`, `Mrs`, `Ms`, `Miss`, `Sir` (optional period, case-insensitive).
- If a prefix or symbol was removed and more than one word remains, keep only the first word.
- Otherwise keep the full cleaned name.
- Derive cleaned first/last names from the result: first token -> first name; remaining tokens -> last name; if only one token, last name is blank.
- Examples:
  - `Dr. Mary Ann` -> `Mary`
  - `Jane Smith` -> `Jane Smith`
  - `Prof. John` -> `John`
  - `Dr. Jane` -> `Jane`
  - `John 🚀 Smith` -> `John` (symbol removed, more than one word)
  - `LaTasha Woods` -> `LaTasha Woods` (case preserved)
  - `Jane O'Connor` -> `Jane O'Connor` (apostrophe preserved)

**Company names**
- Normalize Unicode, remove trademark/emoji/symbols, collapse whitespace.
- Handle parenthetical aliases:
  - If the outer name is a short acronym and the parenthetical is a longer full name, use the parenthetical: `TFWW, Inc (TForce Worldwide)` -> `TForce Worldwide`.
  - If the parenthetical starts with `now `, use the new name: `Quarry (now Marketbridge)` -> `Marketbridge`.
  - Otherwise remove the parenthetical: `Golden Star Technology Inc (GST)` -> `Golden Star Technology`.
- Remove trailing marketing headlines:
  - Always split on ` | `, ` – `, ` — `.
  - Remove a trailing ` - ...` only when the suffix is a known headline pattern such as `Powered by ...`, `Formerly ...`, `A ... Company`, `Part of ...`.
  - Remove `, from ...` (e.g., `Innovative, from Clarivate` -> `Innovative`).
  - Do not blindly remove every hyphenated suffix; `ITS - Internet Travel Solutions` should stay intact.
- Remove legal suffixes repeatedly from the end, allowing commas/periods:
  - `Inc`, `Incorporated`, `LLC`, `L.L.C.`, `Ltd`, `Limited`, `LLP`, `Corp`, `Corporation`, `Co`, `Company`, `Pte Ltd`, `Co Ltd`, `GmbH`, `B.V.`, `S.A.`, `SAS`, `SARL`, `AG`, `Oy`, `AB`, `Pty Ltd`.
- Examples:
  - `Acme Inc` -> `Acme`
  - `Northwind LLC` -> `Northwind`
  - `Example Ltd.` -> `Example`
  - `Automated Logistics Systems, LLC.` -> `Automated Logistics Systems`
  - `Hubbard Supply Co.` -> `Hubbard Supply`
  - `xiQ, Inc.` -> `xiQ`
  - `J2 Resources, LLC` -> `J2 Resources`
  - `Quantum Outsourcing Group®` -> `Quantum Outsourcing Group`
  - `Forceget Supply Chain Logistics - Powered by AI` -> `Forceget Supply Chain Logistics`
  - `TFWW, Inc (TForce Worldwide)` -> `TForce Worldwide`

### 7.5 Company and title keys

- **Company key:** prefer the registrable domain from `Company Website`; otherwise use the cleaned company name with non-alphanumeric characters removed. This groups multiple leads at the same company and is the unit of company-fit AI classification.
- **Title key:** lowercase, trim, collapse whitespace, remove punctuation that does not change meaning. This groups exact duplicate titles (e.g., 35 `Sales Manager` rows become one AI classification).
- Upsert unique companies into `campaign_companies` and unique titles into `campaign_titles` during import. This makes progress and AI batching simple.

### 7.6 Batching and checkpoints

- Parse/insert in batches of ~500 rows.
- Maintain a `lastProcessedRow` checkpoint in the job (for resume). On resume, re-open the blob, skip rows up to the checkpoint, and continue. Re-reading a 10-50 MB file is acceptable for the target scale.
- Seed the duplicate-email set from `SELECT email_normalized FROM leads WHERE campaign_id = ?` on resume.
- Use `INSERT ... ON CONFLICT DO NOTHING` as a safety net.
- Record issues in batches.
- Update campaign counters after each batch.

### 7.7 Stats produced by preprocessing

- `total_imported`
- `parse_errors`
- `blank_emails`
- `malformed_emails`
- `duplicate_emails`
- `after_cleaning`
- `companies_scored` (0 until company fit)
- `titles_scored` (0 until title fit)

For the provided sample, the deterministic expectation is:

```text
337 total
- 114 blank
-   6 malformed
-   7 duplicate
= 210 accepted
```

These counts should be asserted in an automated test using the reference CSV.

### 7.8 Edge cases

- Empty CSV / header-only CSV -> fail with a clear campaign error.
- Missing/duplicate required headers -> fail before import.
- Extra unknown columns -> preserve in `raw_data`, ignore for qualification.
- Huge descriptions -> truncate only when building AI input; store the full value.
- Leading/trailing spaces in emails -> trim; duplicates are case-insensitive.
- Duplicate company names with different domains -> separate company keys; this is safer than merging distinct businesses.
- Same company with different website TLDs -> company key may differ; the AI may classify both, but the cache still avoids duplicate identical inputs.
- CSV with no `Company Website` -> domain check is unverifiable; drop at post-fit with a distinct reason and count it under domain mismatch/unverifiable.
- Campaign deletion -> cascade DB rows and delete blobs.

---

## 8. ICP Extraction and AI Qualification Workflow

### 8.1 PDF text extraction

- Download the ICP PDF from Blob.
- Extract text with `unpdf`.
- If the PDF has no extractable text (scanned/image-only), fail with a clear message: "This PDF has no extractable text. Please upload a text-based PDF." Do not silently invent ICP fields.
- Store `icp_text` on the campaign and keep the original PDF in Blob.

### 8.2 Structured ICP extraction

Use a hybrid approach:

1. **Deterministic parser first** for the provided ICP layout.
   - Parse known headings: `ORGANIZATION`, `ICP VERSION`, `COMPANY`, `DOMAIN`, `COMPANY DESCRIPTION`, `LEAD MAGNET`, `BEST-FIT SEGMENTS`, `DESCRIPTION`, `INDUSTRY`, `NICHE`, `SUB-NICHE`, `PAINS`, `SOLUTIONS`, `VALUE PROP`, `HEADCOUNT`, `TARGET LOCATION`, `PRIMARY BUYER TITLES`, `SECONDARY BUYER TITLES`, `POSITIVE FIT SIGNALS`, `NEGATIVE FIT SIGNALS`, `DISQUALIFYING SIGNALS`.
   - Parse list values and section values.
   - Validate with a Zod schema.
2. **LLM fallback** if required fields are missing or the layout is different.
   - Send the extracted text with a strict extraction schema.
   - Validate and merge.
3. **Warnings** for missing/ambiguous fields.
   - Store `icp_warnings` and show them on the Files tab.
   - The user can still edit the prompts manually.

Required fields for good prompts:
- Company description
- Target segment / best-fit segments
- Industry / niche / sub-niche
- Headcount ranges
- Target locations
- Primary/secondary buyer titles
- Positive/negative/disqualifying signals
- Pains/solutions/value proposition

### 8.3 Prompt generation

Prompts are generated deterministically from the structured ICP (not by an LLM) so they are consistent, auditable, and editable.

**Company-fit prompt** includes:
- Role and task.
- ICP organization/segment context.
- Target segment and broader best-fit segments.
- Industry/niche/sub-niche.
- Headcount ranges.
- Target locations.
- Company description, pains, solutions, value proposition.
- Positive/negative/disqualifying signals.
- The company data fields that will be supplied per item.
- Explicit decision rules: use only provided data; do not invent; `fit` only when segment and firmographics align; outside headcount/location -> `no_fit`; disqualifying signal -> `no_fit`; ambiguous -> `no_fit` with a reason.
- Output contract: JSON with `fit` (`fit`/`no_fit`), `confidence` (0-1), and `reason` (short).

**Title-fit prompt** includes:
- Role and task.
- ICP segment and primary/secondary buyer titles.
- Seniority/department expectations.
- The lead title/seniority/department that will be supplied.
- Rules: fit for decision-makers in sales/marketing/strategy; consider equivalent titles; no fit for unrelated functions; ambiguous -> `no_fit`.
- Output contract: same JSON shape.

The editable prompt is the instruction body. The app appends a fixed, non-editable output-format suffix so users cannot accidentally break JSON parsing. The prompt hash includes the effective prompt, model, schema version, and ICP hash.

### 8.4 Prompt editing and versioning

- Prompts tab shows both prompts in monospace textareas with character counts.
- Actions: Save, Reset to generated, Copy.
- Saving updates `company_prompt`, `title_prompt`, increments `prompt_version`, recomputes `prompt_hash`, and sets `prompts_dirty` if the campaign already has AI results.
- Starting a run snapshots the effective prompts, prompt hash, and model into `company_prompt_used`, `title_prompt_used`, `prompt_hash_used`, `llm_model_used`. The final list and export read the snapshot, so later edits never rewrite the prompts that produced existing results.
- If prompts are dirty after a completed run, show a banner: "Prompts changed. Re-run qualification to apply them."
- Re-running:
  - Reset `campaign_companies`, `campaign_titles`, and lead fit statuses for the campaign (or create a new run record; v1 resets current results).
  - Keep preprocessing results and cleaned names.
  - Run company fit -> title fit -> post-fit with the new prompt hash.
  - The `ai_cache` may still serve results for unchanged inputs if the new prompt hash matches; otherwise new calls are made.

### 8.5 Company fit

- Input: unique `campaign_companies` with `status = 'pending'`.
- Batch size: 8-10 companies per LLM request.
- Input fields per company: cleaned/original name, domain/website, industry, industry tags, products/services (truncated), description (truncated), exact employee count, employee range, country/state/city, revenue/funding context if present.
- Prompt: the current effective company-fit prompt.
- Output: array of `{ key, fit, confidence, reason }`.
- Validate:
  - All requested keys are present.
  - `fit` is exactly `fit` or `no_fit`.
  - Confidence is 0-1.
  - Reason is non-empty and bounded.
- Persist:
  - `ai_cache` entry keyed by `(stage, prompt_hash, input_key, input_hash)`.
  - `campaign_companies` status/fit/confidence/reason.
  - Update all leads at that `company_key`:
    - `company_fit = fit`
    - `company_fit_reason`
    - `status = 'company_fit'` or `'company_no_fit'`
  - Increment `companies_scored`, `company_fit`, `company_no_fit`.
- Only leads with `company_fit = fit` proceed to title fit.
- If a company batch fails after retries:
  - Mark those companies `error`, increment `ai_errors`.
  - Do not silently mark them fit.
  - Continue with other batches; the campaign can complete with a warning and a retry action.

### 8.6 Title fit

- Input: unique `campaign_titles` that have at least one lead with `company_fit = fit` and `status = 'company_fit'`.
- Batch size: 25-30 titles per LLM request.
- Input fields per title: original title, normalized title, seniority, department, target segment, primary/secondary buyer titles.
- Prompt: the current effective title-fit prompt.
- Output: same validated JSON shape.
- Persist:
  - `ai_cache` entry.
  - `campaign_titles` status/fit/confidence/reason.
  - Update leads at that `title_key` that passed company fit:
    - `title_fit = fit`
    - `title_fit_reason`
    - `status = 'title_fit'` or `'title_no_fit'`.
  - Increment `titles_scored`, `title_fit`, `title_no_fit`.
- Only leads with both fits proceed to post-fit.

### 8.7 Post-fit checks

Run only for leads with `company_fit = fit` and `title_fit = fit`.

1. **Personal email check**
   - Public providers: `gmail.com`, `googlemail.com`, `yahoo.com`, `ymail.com`, `hotmail.com`, `outlook.com`, `live.com`, `msn.com`, `icloud.com`, `me.com`, `aol.com`, `protonmail.com`, `proton.me`.
   - Exception: if the company's domain is the same as the email provider, keep the lead (e.g., company `Gmail`, email `jamie@gmail.com`).
   - Otherwise drop with `dropped_personal_email`; increment `personal_email_dropped`.
2. **Company email-domain matching**
   - Company domain comes from `Company Website` (registrable domain, strip protocol/path/subdomain).
   - Keep when:
     - Exact registrable domain match.
     - Same registrable label ignoring TLD (`acme.io` vs `acme.com`).
     - Subdomain relationship.
     - Strong prefix/common-prefix/similarity match for reasonable variants (`certifiedpower.com` vs `certifiedpowersolutions.com`, `johnsbrothers.com` vs `johnsbrotherssecurity.com`).
     - Email domain acronym matches the cleaned company name (`gstes.com` for Golden Star Technology).
     - A significant company-name token appears in the email domain (`santoniworldwide.com` for Santoni).
   - Drop clear mismatches (`lee@otherco.com` vs `acme.com`) with `dropped_domain_mismatch`; increment `domain_mismatch_dropped`.
   - If the website is a link aggregator/social profile, fall back to the company name/email domain relationship; if still unverifiable, drop with a distinct `domain_unverifiable` reason counted under domain mismatches.
   - Store the match reason/score for audit.
3. **Name cleaning enforcement**
   - Ensure the final list uses `cleaned_full_name` / `cleaned_first_name` / `cleaned_last_name` and `cleaned_company_name`.
   - If cleaning produced an empty value, keep the original value and record a warning; do not blank a lead.
4. **Final status**
   - Qualified -> `status = 'qualified'`.
   - Dropped -> terminal status with a reason.
   - Increment `final_qualified` for qualified leads.

### 8.8 Finalize

- Recompute authoritative stats from `leads` and `lead_issues`.
- Mark the campaign `completed` (or `completed` with an `ai_errors` warning).
- Set `completed_at`.
- Make the export available.
- Emit a `processing_events` entry with the final breakdown.

### 8.9 AI batching, caching, and validation

- Use a provider interface with two methods: `classifyCompanies(batch)` and `classifyTitles(batch)`.
- Default implementation: Gemini via its OpenAI-compatible chat completions endpoint, with `temperature: 0`, JSON schema/structured output, and a configurable model (`LLM_MODEL`, default `gemini-3.5-flash-lite`; `gemini-3.8-flash` for benchmarking).
- Batch sizes and concurrency are configurable:
  - `AI_COMPANY_BATCH_SIZE` (default 8)
  - `AI_TITLE_BATCH_SIZE` (default 25)
  - `AI_CONCURRENCY` (default 3)
- Retries:
  - 429/5xx/network -> exponential backoff with jitter, respect `Retry-After`.
  - Invalid JSON/schema -> one repair attempt, then per-item retry, then mark errors.
  - 400/auth errors -> fail fast with a clear message (do not retry endlessly).
- Validation:
  - Zod schema for the batch response.
  - Ensure every requested key is returned exactly once.
  - Reject unknown keys.
  - Do not default missing results to `fit`.
- Caching:
  - Check `ai_cache` before calling the model.
  - Cache key: `(stage, prompt_hash, input_key, input_hash)`.
  - `prompt_hash` includes the effective prompt, model, schema version, and ICP hash.
  - This avoids duplicate calls across campaigns, retries, and re-runs with unchanged prompts.
- Cost control:
  - Preprocess before AI.
  - Deduplicate companies/titles.
  - Only title-fit company-fit-passed leads.
  - Truncate long text fields.
  - Batch requests.
  - Keep the static prompt first to benefit from provider prompt caching.

### 8.10 Domain matching policy - proposed default

The assignment gives explicit examples only for TLD variation. The proposed default is conservative but allows clearly related variants:

1. Personal provider check first (with the company-domain exception).
2. Exact registrable domain -> keep.
3. Same registrable label ignoring TLD -> keep (`acme.io` vs `acme.com`).
4. Subdomain relationship -> keep.
5. Common prefix of normalized labels >= 5 characters -> keep (`certifiedpower` / `certifiedpowersolutions`, `johnsbrothers` / `johnsbrotherssecurity`).
6. Normalized similarity >= 0.8 -> keep (`insourcess` / `insource`).
7. Email label equals the acronym of the cleaned company name -> keep (`gst` for Golden Star Technology).
8. A cleaned company-name token of length >= 5 appears in the email label (or vice versa) -> keep (`santoni` / `santoniworldwide`).
9. Otherwise -> drop as domain mismatch.

All matches store a reason and score. The policy is configurable so it can be tightened or relaxed after reviewing the sample output. This is an open question for confirmation (section 14).

---

## 9. Batch Processing and Scalability Strategy

### 9.1 Worker tick loop

Each `/api/worker/tick` invocation:

1. Authenticate the request.
2. Claim a runnable job:
   - `status = 'queued'` and `run_after <= now()`, or
   - `status = 'running'` with a stale lease.
3. Load the campaign and current stage.
4. If the campaign is paused, exit and leave the job paused.
5. Run the current stage in a loop until:
   - the stage completes, or
   - the time budget is nearly exhausted (default 45 seconds; route `maxDuration = 60`).
6. Persist counts/checkpoint and emit a `processing_events` entry.
7. If the stage is complete, advance to the next stage.
8. If more work remains, publish the next tick via QStash (or return `hasMore: true` to the client-triggered fallback).
9. Release the lease / mark the job complete.

The worker must be safe to run concurrently: the lease and idempotent queries prevent double processing.

### 9.2 Batch sizes

| Operation | Default batch size | Notes |
| --- | --- | --- |
| CSV parse + lead insert | 500 rows | Parameter limits and memory. |
| Lead issue insert | 500 rows | |
| Company AI request | 8-10 companies | Controls tokens and error blast radius. |
| Title AI request | 25-30 titles | Titles are short. |
| Lead status update | 500-1000 rows | Use `UPDATE ... FROM (VALUES ...)` or chunked updates. |
| Post-fit processing | 1000 leads | Pure CPU/DB work. |
| Time budget per tick | 45s | Safe under a 60s function limit; configurable. |
| AI concurrency | 3 | Avoid rate-limit spikes; configurable. |

### 9.3 Progress tracking

- Campaign counters provide fast dashboard/overview reads.
- `processing_events` provides a recent-activity/error log.
- `progress` is computed from stage weights and counts:
  - Import: 0-10%
  - Clean: 10-20%
  - Company Fit: 20-55%
  - Title Fit: 55-80%
  - Finalize/Post-fit: 80-100%
- The UI polls `/api/campaigns/[id]/progress` every 1.5-2 seconds while status is `processing`/`queued`.
- Polling stops when the campaign is `completed`, `failed`, or `paused`.
- The campaign detail page can also refresh server data on navigation; polling is only for live progress.

### 9.4 Retries and error handling

- Job attempts: default 5, exponential backoff.
- AI requests: 3 retries with jitter; 429 respects `Retry-After`.
- Per-row CSV errors: never abort the file; record and continue.
- Header/schema errors: fail fast with a user-actionable message.
- AI batch errors: mark affected companies/titles `error`, continue other batches, surface `ai_errors`.
- Fatal errors (invalid API key, missing database, corrupt file): set campaign `failed`, store `last_error`, allow retry after the user fixes the cause.
- All errors are logged to `processing_events` with stage and metadata; sensitive values (API keys) are never logged.

### 9.5 Pause, resume, and recovery

- **Pause:** set campaign `paused`, job `paused`; the worker checks before each batch and exits.
- **Resume:** set campaign `queued`, job `queued`; publish a tick. Work continues from the database checkpoint.
- **Crash recovery:** a running job with a stale lease is reclaimed by the next tick or `/api/cron/recover`.
- **Interrupted import:** resume from `lastProcessedRow`; duplicate emails are caught by the set/unique constraint.
- **Interrupted AI stage:** pending companies/titles are queried again; cached results are reused.
- **Interrupted post-fit:** leads still in `title_fit` status are picked up again; qualified leads are not reprocessed.

### 9.6 Database efficiency

- Batch inserts and updates; no per-row queries in loops.
- Indexes on `(campaign_id, status)`, `(campaign_id, company_key)`, `(campaign_id, title_key)`, and `(campaign_id, created_at, id)`.
- Use `COUNT(*)` with filters only where indexed; otherwise use denormalized counters.
- Paginate with `LIMIT/OFFSET` for the target scale; switch to keyset pagination if needed.
- Use `ON CONFLICT` for idempotent writes.
- Use transactions only where atomicity matters (job claim, stage transition); avoid long transactions during AI calls.
- Use the Neon serverless Pool and keep transactions short.

### 9.7 Avoiding unnecessary AI requests

- Preprocess and drop invalid/duplicate leads first.
- Classify each unique company once per campaign/prompt version.
- Classify each unique title once per campaign/prompt version.
- Only title-fit leads that passed company fit.
- Cache results in `ai_cache` keyed by prompt hash.
- Skip already-classified entities on resume/retry.
- Batch multiple entities per request.
- Truncate long descriptions and product lists.
- Reuse results across campaigns when the effective prompt hash is identical.
- Do not call the LLM for deterministic checks (email, domain, names).

### 9.8 Performance targets

These are targets, not guarantees:

- Import/clean 30,000 rows in under ~60 seconds on a warm function.
- Process a few thousand unique companies with bounded concurrency and progress updates every tick.
- Leads table first page under ~500 ms with indexes.
- CSV export streams in chunks; memory stays bounded.
- The UI remains responsive during processing; no full-table loads.

### 9.9 Large-dataset plan

- Stream CSV from Blob; never load the whole file into memory.
- Batch DB writes and AI requests.
- Deduplicate companies/titles aggressively.
- Use a DB-backed queue and checkpoints; a timeout never loses completed work.
- Cap AI batch sizes and concurrency.
- Use progress counters rather than expensive aggregate queries during processing.
- Test with the provided sample now; test with the larger evaluation dataset when it is available. Do not fabricate production data.

---

## 10. Development Phases

Given the assignment deadline (4 December 2026, EOD), the plan is ordered by critical path. Phases 1-7 are required for a complete submission; phase 8 is hardening as time allows.

| Phase | Deliverables | Acceptance criteria | Priority |
| --- | --- | --- | --- |
| **1. Foundation** | Env validation, Drizzle schema, migrations, Neon client, shared types, UI shell/sidebar, Tailwind theme tokens, `.env.example`, fix `.gitignore` to allow it. | App builds; DB migration runs; `/campaigns` renders an empty state. | Critical |
| **2. Campaign CRUD + uploads** | Campaign list/create/detail/delete; CSV/PDF upload to Blob; file records; create form with progress; Files tab. | Can create a campaign with the sample CSV and ICP PDF; files are stored and listed. | Critical |
| **3. CSV import + preprocessing** | Streaming parser, header validation, email rules, duplicate detection, name cleaning, company/title upserts, issue recording, counters, import/clean job. | Sample CSV yields 337 total, 114 blank, 6 malformed, 7 duplicate, 210 accepted; rows continue after errors. | Critical |
| **4. ICP extraction + prompts** | PDF text extraction, deterministic ICP parser + LLM fallback, prompt builder, Prompts tab, save/reset/copy, prompt version/hash. | Reference ICP produces the expected fields and editable prompts; saved prompts persist. | Critical |
| **5. AI qualification** | Provider adapter, structured output, company fit, title fit, AI cache, retries, post-fit personal/domain/name checks, final statuses. | Sample campaign runs end-to-end; company/title fits and post-fit drops are recorded with reasons; final qualified list exists. | Critical |
| **6. Worker + progress** | DB-backed job queue, lease, tick worker, QStash trigger, pause/resume, retry, stale-job recovery, progress endpoint, polling UI, step indicator. | Progress updates live; pause/resume works; a forced worker restart resumes from the last completed batch. | Critical |
| **7. Leads, overview, export** | Leads table with filters/pagination, CSV export, overview cards, processing breakdown, campaign status badges, dashboard counts. | Wireframe screens are functional; export contains the final qualified list. | Critical |
| **8. Hardening + deployment** | Unit tests, large-file checks, error states, empty states, accessibility/responsive polish, README, deployment, env setup, smoke test. | Deployed URL works end-to-end; README explains architecture and large-dataset handling; `.env.example` is committed. | High |

### 10.1 Suggested build order within the deadline

1. Schema + campaign CRUD + uploads.
2. CSV import/clean + stats (the deterministic core).
3. ICP extraction + prompts.
4. AI company/title fit + post-fit.
5. Worker/queue/progress/pause/resume.
6. Leads/overview/export.
7. Deploy and smoke test.
8. Add tests and polish.

If time is tight, keep the worker DB-backed and use the client-triggered tick fallback first; add QStash immediately after the pipeline works. Do not cut the AI cache or idempotency, because they are central to the scalability requirement.

### 10.2 Testing plan

**Unit tests (Vitest)**
- Email normalization/validation and the sample's malformed cases.
- Duplicate detection with case/whitespace variants.
- Person-name cleaning examples from the assignment.
- Company-name cleaning examples from the assignment.
- Domain matching examples and close-variant policy.
- CSV header validation and parse-error recovery.
- ICP parser on the reference PDF text.
- Prompt builder includes required ICP fields and output contract.
- Progress computation and state transitions.
- AI response validation (missing keys, invalid fit values, retries).

**Integration/manual tests**
- Create a campaign with the reference CSV + ICP; verify preprocessing counts.
- Edit prompts; verify version/hash change.
- Run qualification; verify company/title fit counts and final list.
- Verify personal-email and domain-mismatch drops with the sample's synthetic rows.
- Export CSV and inspect headers/values.
- Pause/resume; refresh; verify progress persists.
- Simulate a stale job; verify recovery.
- Invalid CSV header, empty CSV, scanned PDF, invalid LLM key, rate-limit response.
- Deployed URL smoke test.

**Load test**
- Use the larger evaluation dataset when provided.
- If not provided, do not fabricate production data; rely on the sample plus unit/integration tests and the architecture's batching/checkpoint design.

---

## 11. Deployment Strategy

### 11.1 Environment variables

| Variable | Required | Purpose |
| --- | --- | --- |
| `DATABASE_URL` | Yes | Neon pooled connection string used by the app. |
| `DATABASE_URL_UNPOOLED` | Yes (migrations) | Direct Neon connection for `drizzle-kit migrate`. |
| `BLOB_READ_WRITE_TOKEN` | Yes (production) | Vercel Blob access. |
| `GEMINI_API_KEY` | Yes | Google AI Studio / Gemini API key. |
| `LLM_BASE_URL` | No | Defaults to `https://generativelanguage.googleapis.com/v1beta/openai/`. |
| `LLM_MODEL` | Yes | Model identifier, default `gemini-3.5-flash-lite` (`gemini-3.8-flash` for benchmarking). |
| `QSTASH_TOKEN` | Yes (recommended) | Publish worker ticks. |
| `QSTASH_CURRENT_SIGNING_KEY` | Yes (recommended) | Verify QStash requests. |
| `QSTASH_NEXT_SIGNING_KEY` | Yes (recommended) | Key rotation support. |
| `APP_BASE_URL` | Yes | Public app URL used in worker callbacks. |
| `WORKER_SECRET` | Yes | Shared secret for the worker route. |
| `CRON_SECRET` | Optional | Protect the recovery cron route. |
| `MAX_CSV_MB` | Optional | Upload limit; default 50. |
| `MAX_PDF_MB` | Optional | Upload limit; default 10. |
| `AI_COMPANY_BATCH_SIZE` | Optional | Default 8. |
| `AI_TITLE_BATCH_SIZE` | Optional | Default 25. |
| `AI_CONCURRENCY` | Optional | Default 3. |
| `WORKER_TIME_BUDGET_MS` | Optional | Default 45000. |

> **Superseded:** `QSTASH_*` and `CRON_SECRET` are no longer used. Scheduled
> qualification runs via GitHub Actions and authenticates with `WORKER_SECRET`.

`.env.example` will list placeholders for all of these. `.gitignore` must be updated to allow `.env.example` while still ignoring real `.env*` files.

### 11.2 Neon setup

1. Create a Neon project/database.
2. Use the pooled connection string for `DATABASE_URL`.
3. Use the direct connection string for `DATABASE_URL_UNPOOLED` and migrations.
4. Choose a region close to the Vercel function region.
5. Run migrations with `drizzle-kit migrate`.
6. Optionally use a Neon branch for preview deployments; v1 can use one production database.

### 11.3 Vercel Blob setup

1. Create a Blob store in Vercel.
2. Add `BLOB_READ_WRITE_TOKEN` to the project.
3. Configure the client upload route with `handleUpload`.
4. Verify uploaded blobs with `head()` before attaching them to a campaign.
5. Delete blobs when a campaign is deleted.

### 11.4 Scheduled qualification (GitHub Actions) — supersedes QStash

> The QStash setup below is historical. The implemented scheduler is the GitHub
> Actions workflow `.github/workflows/qualification-worker.yml`; see the README
> for its repository secrets.

1. Create an Upstash QStash account.
2. Add `QSTASH_TOKEN` and signing keys.
3. Publish ticks to `${APP_BASE_URL}/api/worker/tick`.
4. Verify signatures in the worker route.
5. Configure retries (e.g., 3) and a delay for backoff.
6. If QStash is not available, use the client-triggered tick fallback plus Vercel Cron recovery.

### 11.5 Vercel deployment

1. Push the repo to GitHub (public, per the assignment).
2. Import the repo into Vercel.
3. Set all environment variables for Production (and Preview if needed).
4. Set the build command to `npm run build`.
5. Set the worker route's `maxDuration` to 60 seconds (or 300 on a plan that supports it).
6. Configure a Vercel Cron for `/api/cron/recover` if available (minute-level on Pro; daily on Hobby is only a safety net).
7. Deploy and run the smoke test.
8. Keep the production alias stable throughout the evaluation period.

### 11.6 Migrations

- Generate migrations with `drizzle-kit generate`.
- Apply them with `drizzle-kit migrate` against `DATABASE_URL_UNPOOLED`.
- Do not run migrations on every cold start.
- Run migrations before deploying application code that depends on new columns/tables.
- For a solo assignment, a manual pre-deploy migration step is sufficient; a GitHub Action can automate it later.

### 11.7 Observability

- Structured server logs for job ticks, stage transitions, AI batch failures, and export errors.
- `processing_events` for user-visible progress/errors.
- `/api/health` reports DB connectivity, Blob token presence, LLM key presence, and queue configuration (without exposing secrets).
- Optional uptime monitor on the deployed URL.
- Keep AI request/response metadata (model, prompt hash, token usage if available) for audit.

### 11.8 Security

- All LLM/DB/Blob secrets stay server-side.
- Worker/cron routes require secrets; QStash requests are signature-verified.
- Validate file type, extension, and size.
- Use parameterized queries via Drizzle.
- React escapes rendered data; avoid `dangerouslySetInnerHTML`.
- No auth in v1 per the assignment; document that the deployment is public. Optionally add a shared password gate later if desired.
- Delete blobs when deleting campaigns.
- Do not log full email addresses or API keys in error messages; use campaign/lead IDs where possible.

### 11.9 README and submission artifacts

The final repo must include:
- `README.md` with architecture, pipeline, scalability approach, local setup, env vars, and deployment instructions.
- `.env.example` with all required variables.
- Clear local run instructions (`npm install`, `npm run db:migrate`, `npm run dev`).
- The deployed URL and public GitHub repo link for submission.

---

## 12. Risks and Mitigations

| Risk | Impact | Mitigation |
| --- | --- | --- |
| Vercel request body limit for large CSV | Upload fails | Client-side direct upload to Vercel Blob; stream from Blob. |
| Serverless function timeout | Partial processing | DB-backed job queue, checkpoints, bounded ticks, QStash chaining. |
| AI rate limits/cost | Slow/failed qualification | Batching, deduplication, caching, concurrency limits, retries/backoff. |
| ICP PDF layout varies | Bad prompts | Deterministic parser + LLM fallback + editable prompts + warnings. |
| Scanned PDF | No ICP text | Clear error; no fabricated fields; ask for text-based PDF. |
| Domain matching ambiguity | Wrong drops/keeps | Conservative default, explicit reasons/scores, configurable policy, audit table. |
| Duplicate/whitespace email variants | Duplicate leads | Normalize, in-memory set + DB unique constraint. |
| Malformed CSV rows | Import abort | Streaming parser with per-row error recording; fail only on header/schema errors. |
| Neon connection limits | DB errors | Serverless driver, short transactions, batch writes. |
| No auth on public URL | Lead data exposure | Document; optional shared password gate; do not expose secrets. |
| Deadline pressure | Incomplete submission | Critical-path phases; defer Settings polish/advanced audit UI. |
| No larger dataset | Unknown load behavior | Design for scale; test when dataset is provided; no fabricated production data. |

---

## 13. Assumptions

These assumptions are explicit and should be corrected if wrong:

1. The application is single-tenant; no login/roles in v1.
2. The uploaded CSV uses the same 49-column structure as the sample.
3. The uploaded ICP PDF is text-based (not a scanned image).
4. The campaign targets the ICP segment detailed in the PDF (Market Research & Consulting Firms) by default.
5. The broader best-fit segment list is context, not a mandate to accept every listed segment.
6. The LLM provider is Google Gemini (OpenAI-compatible endpoint); the model is configurable.
7. Vercel Blob and QStash are acceptable production services.
8. The final export should contain the qualified leads with cleaned names and fit results; exact export columns are open for confirmation.
9. The larger evaluation dataset will be supplied separately if load testing is required.
10. The assignment's missing section number (no section 9) is a PDF numbering issue, not a missing requirement.

---

## 14. Open Questions and Approval Gate

### 14.1 Resolved decisions

Confirmed by the user on 2 December 2026:

| # | Decision | Outcome |
| --- | --- | --- |
| 1 | LLM provider | **Google Gemini** via the OpenAI-compatible endpoint. Default model `gemini-3.5-flash-lite` (`gemini-3.8-flash` as a benchmark alternative), overridable with `LLM_MODEL`. Key supplied via `.env.local`/Vercel env vars, never in chat or git. |
| 2 | Domain matching | **Conservative variants** — exact, TLD-variant, subdomain, common prefix >= 5 chars, similarity >= 0.8, acronym, and company-name-token matches are kept; clear mismatches drop. |
| 3 | Export columns | **All 49 original columns plus** cleaned names, `company_fit`, `title_fit`, confidences, and reasons. |
| 4 | Processing start | **Two-phase** — auto-preprocess after upload, then review/edit prompts and click **Run qualification**. |
| 5 | Target segment | **Detailed ICP segment** (Market Research & Consulting Firms); the broader best-fit list is prompt context only. |
| 6 | Authentication | **Public deployment**, no login. Documented in the README. |

### 14.2 Still needed from you

1. **`GEMINI_API_KEY`** — add it to `.env.local` (and Vercel env vars later). I will not ask you to paste it in chat.
2. **Neon credentials** — `DATABASE_URL` (pooled) and `DATABASE_URL_UNPOOLED` (direct, for migrations), or confirm I should build the schema against a database you supply.
3. **Vercel Blob + QStash** — confirm these services are acceptable. If not, I will use the client-triggered worker plus Vercel Cron instead.
4. **Larger dataset** — optional, for load testing only; the sample is enough to build and verify.

### 14.3 Approval checklist

- [ ] Architecture approved (Next.js + Drizzle + Neon + Vercel Blob + LLM + DB queue/QStash).
- [ ] Dependency list approved.
- [ ] Database schema approved.
- [ ] CSV preprocessing rules approved.
- [ ] Domain matching policy approved.
- [ ] Prompt/ICP workflow approved.
- [ ] Export column format approved.
- [ ] Processing start behavior approved.
- [ ] Credentials/services available.
- [ ] Permission to install dependencies and begin implementation.

**No implementation will start until this plan is approved.**
