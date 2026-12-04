# LeadPilot

AI-powered lead qualification. Upload a leads CSV and an ICP PDF, then qualify
companies and titles against the ICP.

Built with Next.js (App Router), React, TypeScript, Tailwind CSS, Neon
PostgreSQL + Drizzle, Vercel Blob, and Google Gemini (OpenAI-compatible
endpoint). Deployed on Vercel.

> **Status:** Phase 1 (foundation, schema, campaign list) and Phase 2 (campaign
> creation, CSV + ICP PDF upload, storage) are implemented. CSV parsing,
> preprocessing, ICP extraction, prompt generation, and AI qualification are
> **not** implemented yet.

---

## Requirements

- Node.js 20+ (the test script uses Node's built-in TypeScript stripping; this
  repo was verified on Node 22)
- A Neon PostgreSQL database
- A Vercel Blob store (required for production uploads)
- Optional for later phases: a Gemini API key

---

## Setup

### 1. Install dependencies

```bash
npm install
```

### 2. Configure environment

```bash
cp .env.example .env.local
```

Fill in `.env.local`. `.env.local` is git-ignored; never commit real
credentials.

| Variable | Required now | Purpose |
| --- | --- | --- |
| `APP_BASE_URL` | Yes after deployment | App base URL: `http://localhost:3000` locally, the deployed production URL in production. Used for same-origin checks and links. |
| `DATABASE_URL` | Yes | Pooled Neon connection string used at runtime. |
| `DATABASE_URL_UNPOOLED` | For migrations | Direct Neon connection used by `drizzle-kit`. |
| `BLOB_READ_WRITE_TOKEN` | Production | Vercel Blob read/write token. Without it, development falls back to local disk. |
| `ADMIN_PASSWORD` | Yes | Single-owner administrator password (at least 12 characters). |
| `SESSION_SECRET` | Yes | HMAC key for signed session cookies (at least 32 characters). |
| `SESSION_TTL_HOURS` | No | Session lifetime in hours (default `12`). |
| `MAX_CSV_MB` | No | CSV size cap in MB (default `100`). |
| `MAX_PDF_MB` | No | ICP PDF size cap in MB (default `10`). |
| `GEMINI_API_KEY` | Later | Gemini key for qualification (Phase 4+). |
| `WORKER_SECRET` | Scheduled qualification | Bearer secret for `POST /api/cron/qualification`; at least 32 characters. Must match the `LEADPILOT_WORKER_SECRET` GitHub Actions repository secret. |

`next build` and static analysis do not require credentials. Code that needs a
value fails at request time with an actionable message instead.

### 3. Apply the database migration

The schema and the initial migration (`src/server/db/migrations/0000_*.sql`)
already exist. Apply it once to a fresh database:

```bash
npm run db:migrate
```

Useful commands:

```bash
npm run db:generate   # generate a migration after a schema change
npm run db:check      # check migration consistency
npm run db:studio     # open Drizzle Studio
```

### 4. Run the app

```bash
npm run dev
```

Open [http://localhost:3000](http://localhost:3000).

---

## File storage

The app supports three storage modes, chosen automatically:

| Mode | When | Behavior |
| --- | --- | --- |
| `blob` | `BLOB_READ_WRITE_TOKEN` is set | Files upload **directly from the browser to Vercel Blob**, then the server verifies and attaches them. This is the production path. |
| `local` | No Blob token and `NODE_ENV !== "production"` | Files are written to `.data/uploads/` on the local machine. Development only. |
| `unconfigured` | No Blob token and `NODE_ENV === "production"` | Uploads are disabled with a clear warning. The serverless filesystem is never used as storage. |

`.data/` is git-ignored.

### Manual Vercel Blob setup

### Manual Vercel Blob setup

1. In the Vercel dashboard, open your project → **Storage** → **Create
   Database** → **Blob**.
2. Connect the store to the project. Vercel adds `BLOB_READ_WRITE_TOKEN` to
   the project environment automatically.
3. For local development, copy the token from the store's `.env.local` snippet
   (or `vercel env pull`) into your local `.env.local`.
4. Redeploy (or restart `npm run dev`) so the new environment variable is
   loaded.

### Migrating existing public files to a private Blob store

Public Blob stores cannot be converted to private. To make existing uploads
private, provision a new private store and migrate existing files before
switching the production token:

1. Provision a new **private** Blob store in the Vercel dashboard.
2. Keep the existing application `BLOB_READ_WRITE_TOKEN` unchanged.
3. Run the migration script using `OLD_BLOB_READ_WRITE_TOKEN` (old public
   store), `NEW_BLOB_READ_WRITE_TOKEN` (new private store), and the database
   connection.
4. Run `--verify-only` and confirm every destination object passes size and
   content-type checks.
5. Only after successful verification, deploy Phase 6C code with
   `BLOB_READ_WRITE_TOKEN` switched to the new private store token in the same
   deployment.
6. Verify authenticated downloads, CSV imports, and ICP extraction.
7. Retain the old store until all post-deployment checks pass.
8. Delete the old public store only after successful verification.

**Warning:** Deploying Phase 6C code while the active
`BLOB_READ_WRITE_TOKEN` still points to the old public store breaks all private
reads (downloads, CSV import, ICP extraction). Private `get()` calls resolve a
`.private.blob.vercel-storage.com` host against the old store's ID, which does
not serve the object.

Migration must be run serially; concurrent runs are not supported.

Blob stores created for this project must be **private**. See the migration
script in `scripts/migrate-blobs-to-private.mjs`.

---

## Upload flow (Phase 2)

1. The browser validates the file's extension, MIME type, and size as a fast
   first pass.
2. A draft campaign is created immediately (so a failed upload can be retried
   from the campaign's **Files** tab).
3. In `blob` mode, the browser requests a short-lived, scoped upload token from
   `POST /api/campaigns/{id}/upload?kind=csv|icp`. The token is constrained to
   one `campaigns/{campaignId}/{kind}/...` pathname, the allowed content types,
   and the size limit.
4. The browser uploads directly to Vercel Blob with progress reporting.
5. The browser calls `POST /api/campaigns/{id}/files` with the resulting
   pathname. The server:
   - re-checks the pathname scope (campaign + kind),
   - calls Blob `head()` to read the real size and content type,
   - reads at most the first 8 KB and checks the file signature
     (PDF must start with `%PDF-`; CSV must be non-empty UTF-8 text without
     NUL/binary content),
   - upserts the `campaign_files` row (one file per campaign/kind),
   - deletes the replaced blob, if any.
6. In `local` mode, `POST /api/campaigns/{id}/files/local` streams the upload to
   disk with a hard byte cap, then applies the same size, type, and signature
   checks.

Partial failures keep the draft campaign; the Files tab shows which upload is
missing and lets you retry.

### Routes added in Phase 2

| Route | Method | Purpose |
| --- | --- | --- |
| `/api/campaigns/[id]/upload` | `POST` | Issue a scoped Blob client-upload token. |
| `/api/campaigns/[id]/files` | `POST` | Verify a Blob upload and attach it to the campaign. |
| `/api/campaigns/[id]/files/local` | `POST` | Development-only local upload endpoint. |
| `/api/campaigns/[id]/files/[kind]/download` | `GET` | Download an attached file. |

---

## Authentication (single owner)

LeadPilot uses one administrator password, not user accounts.

1. Set `ADMIN_PASSWORD` to a strong password (at least 12 characters).
2. Set `SESSION_SECRET` to a random value (at least 32 characters).
3. Restart the app.

Generate values with:

```bash
openssl rand -base64 24   # ADMIN_PASSWORD
openssl rand -hex 32      # SESSION_SECRET
```

How it works:

- The login server action verifies the password with a constant-time
  comparison and returns a generic failure message.
- On success, the server sets `leadpilot_session`: an HMAC-SHA256-signed,
  HttpOnly cookie with `SameSite=Lax`, `Path=/`, and `Secure` in production.
  The expiry is controlled by `SESSION_TTL_HOURS` (default 12 hours).
- `src/proxy.ts` (Next.js 16's renamed Middleware) redirects unauthenticated
  page requests to `/login` and returns `401` JSON for `/api/*` requests.
- Every dashboard page, server action, and campaign API route also calls
  `requirePageSession()` / `requireSession()` close to the data. The proxy is an
  optimistic gate, not the only control.
- `/api/cron/qualification` is excluded from the browser-session gate and keeps
  authenticating independently with `WORKER_SECRET`.
- Missing or weak auth configuration fails closed: protected routes are denied
  and the login page shows a configuration notice. Authentication is never
  silently disabled.

Logout clears the cookie. Sessions are stateless, so a copied token remains
valid until it expires; rotate `SESSION_SECRET` to invalidate every session.

### Scheduled qualification (GitHub Actions)

`.github/workflows/qualification-worker.yml` invokes the worker route every
five minutes. It needs two GitHub Actions repository secrets:

- `LEADPILOT_WORKER_URL` — the full production URL of
  `POST /api/cron/qualification`, e.g.
  `https://<deployed-app>/api/cron/qualification`.
- `LEADPILOT_WORKER_SECRET` — the same value as `WORKER_SECRET` in the
  deployed app environment. The workflow sends it as a bearer token and the
  route authenticates with a timing-safe comparison; if the two values differ,
  every scheduled run fails with HTTP 401.

---

## Security and privacy limitations

**Read this before deploying.**

- **Single-owner authentication, not multi-user isolation.** One administrator
  password protects the whole app. There are no user accounts and no
  per-campaign ownership; anyone with the password can access every campaign.
  Campaign IDs are not a substitute for accounts.
- **Sessions are stateless.** Logout clears the cookie, but a copied session
  token remains valid until it expires (default 12 hours). Rotating
  `SESSION_SECRET` invalidates all sessions. There is no per-device revocation.
- **Uploaded files use private Blob storage.** Files are served through
  authenticated application routes, not public URLs. The `BLOB_READ_WRITE_TOKEN`
  must belong to a private Vercel Blob store; existing public stores require a
  one-off migration before switching the token.
- **No malware scanning.** The 8 KB prefix inspection rejects mislabeled
  binaries and empty/garbage files, but it is not a virus scanner and does not
  fully parse CSV or PDF content.
- **Rate limiting is best-effort.** It is an in-process map; serverless
  instances do not share it. Use Vercel WAF/edge controls for a real perimeter.
- **Deletion is hard delete.** Deleting a campaign cascades its rows and
  best-effort removes its stored files. Blob cleanup failures are logged but do
  not roll back the database delete.
- **Secrets and file contents are never logged.** API errors return a safe
  `{ error: { code, message, details } }` shape.

The remaining gap is the lack of multi-user ownership. Neither is fixed by the
single-owner login gate.

---

## Scripts

| Command | Description |
| --- | --- |
| `npm run dev` | Start the development server. |
| `npm run build` | Production build. |
| `npm start` | Start the production server. |
| `npm run lint` | Run ESLint. |
| `npm run typecheck` | Run `tsc --noEmit`. |
| `npm test` | Run the Node test suite. |
| `npm run db:generate` | Generate a Drizzle migration. |
| `npm run db:migrate` | Apply migrations. |
| `npm run db:check` | Check migration consistency. |
| `npm run db:studio` | Open Drizzle Studio. |

---

## Tests

```bash
npm test
```

The suite runs with Node's built-in test runner and TypeScript stripping:

- `tests/schema.test.ts` — P0 schema guarantees (prompt/model snapshot, ordered
  CSV headers + row count, one file per campaign/kind, idempotent lead issues,
  `input_hash` in the AI cache key).
- `tests/upload-validation.test.ts` — pure upload rules: extension/MIME/size
  validation, filename sanitization, campaign-scoped pathnames, bounded
  content inspection (CSV/PDF), byte formatting, and attachment headers.
- `tests/auth.test.ts` — auth configuration, constant-time password checks,
  signed/expired/tampered sessions, unauthenticated page/API decisions, safe
  post-login redirects, and the worker endpoint's session-gate exemption.

The test runner prints benign warnings about experimental type stripping and
`MODULE_TYPELESS_PACKAGE_JSON`; tests still pass.

---

## Project structure (Phase 2 additions)

```
src/
  app/
    (dashboard)/campaigns/
      page.tsx                 # campaign list
      new/page.tsx             # create campaign
      [id]/
        layout.tsx             # campaign header + tabs + delete
        page.tsx               # overview
        files/page.tsx         # upload/replace/remove files
        prompts/page.tsx       # honest placeholder
        leads/page.tsx         # honest placeholder
    api/campaigns/[id]/...     # upload token, attach, local upload, download
  components/
    campaigns/                 # create form, dropzone, file slots, tabs, table
    ui/                        # button, alert, empty-state
  lib/
    file-rules.ts              # shared validation/pathname rules
    content-sniff.ts           # bounded CSV/PDF inspection
    upload-client.ts           # browser Blob/local upload helper
    env.ts                     # env schema
  server/
    actions/campaigns.ts       # create/delete campaign, remove file
    db/queries/                # campaign + file queries
    storage/                   # blob, local, inspection, cleanup
    security/                  # origin checks, rate limiting
    validation/                # campaign + upload schemas
    errors.ts                  # AppError + API/action error shapes
tests/
  schema.test.ts
  upload-validation.test.ts
```

---

## Known issues

- `npm audit` currently reports 8 vulnerabilities (4 moderate, 4 high), all
  transitive:
  - **esbuild** (moderate) via `drizzle-kit` → `@esbuild-kit/*`. Dev-only tooling.
  - **zod** (high) and **@vercel/oidc / @vercel/cli-config** (high) via
    `@vercel/blob`. The suggested fix downgrades `@vercel/blob` to `2.4.0`, a
    breaking change; it has not been applied.
  These do not affect the Phase 2 runtime paths, but they should be revisited
  when upstream packages publish compatible fixes.
- Production Blob uploads require `BLOB_READ_WRITE_TOKEN`. Without it, a
  production deployment correctly disables uploads rather than writing to the
  serverless filesystem.

---

## What comes next (not in this phase)

- CSV parsing, cleaning, deduplication, and lead storage.
- ICP PDF text extraction and prompt generation.
- AI company-fit and title-fit qualification with caching and retries.
- Progress tracking, worker ticks, filters, pagination, and CSV export.
