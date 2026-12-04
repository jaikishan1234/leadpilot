import {
  CircleCheck,
  CircleMinus,
  CircleX,
  Info,
  ShieldCheck,
} from "lucide-react";

import { PageHeader } from "@/components/layout/page-header";
import {
  getEnv,
  isAuthConfigured,
  isBlobConfigured,
  isDatabaseConfigured,
  isLlmConfigured,
  isQstashConfigured,
  isWorkerConfigured,
} from "@/lib/env";
import { requirePageSession } from "@/server/auth/session";
import { checkDatabaseConnection } from "@/server/db/queries/health";

export const dynamic = "force-dynamic";

export const metadata = { title: "Settings" };

function ConfiguredBadge({ configured }: { configured: boolean }) {
  if (configured) {
    return (
      <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-50 px-2.5 py-1 text-xs font-medium text-emerald-700 ring-1 ring-inset ring-emerald-200">
        <CircleCheck className="size-3.5" aria-hidden />
        Configured
      </span>
    );
  }

  return (
    <span className="inline-flex items-center gap-1.5 rounded-full bg-zinc-100 px-2.5 py-1 text-xs font-medium text-zinc-600 ring-1 ring-inset ring-zinc-200">
      <CircleMinus className="size-3.5" aria-hidden />
      Not configured
    </span>
  );
}

function IntegrationRow({
  label,
  description,
  configured,
}: {
  label: string;
  description: string;
  configured: boolean;
}) {
  return (
    <div className="flex items-center justify-between gap-4 px-5 py-3.5">
      <div className="min-w-0">
        <p className="text-sm font-medium text-zinc-900">{label}</p>
        <p className="mt-0.5 text-xs text-muted">{description}</p>
      </div>
      <ConfiguredBadge configured={configured} />
    </div>
  );
}

function ConfigRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-baseline justify-between gap-4 px-5 py-3">
      <dt className="text-sm text-muted">{label}</dt>
      <dd className="truncate font-mono text-xs text-zinc-900">{value}</dd>
    </div>
  );
}

export default async function SettingsPage() {
  await requirePageSession();

  const env = getEnv();

  const databaseCheck = isDatabaseConfigured()
    ? await checkDatabaseConnection()
    : null;

  return (
    <>
      <PageHeader
        title="Settings"
        description="Integration status and runtime configuration for this deployment."
      />

      <div className="space-y-6">
        <section className="overflow-hidden rounded-xl border border-border bg-surface">
          <div className="flex items-center gap-2 border-b border-border px-5 py-4">
            <ShieldCheck className="size-4 text-zinc-500" aria-hidden />
            <h2 className="text-sm font-semibold text-zinc-900">
              Integrations
            </h2>
          </div>
          <div className="divide-y divide-border">
            <IntegrationRow
              label="Database (Neon PostgreSQL)"
              description="Campaigns, leads, jobs, and AI cache."
              configured={isDatabaseConfigured()}
            />
            <IntegrationRow
              label="File storage (Vercel Blob)"
              description="CSV lead lists and ICP PDFs."
              configured={isBlobConfigured()}
            />
            <IntegrationRow
              label="LLM (Google Gemini)"
              description="Company-fit and title-fit classification."
              configured={isLlmConfigured()}
            />
            <IntegrationRow
              label="Background jobs (QStash)"
              description="Durable worker ticks with retries."
              configured={isQstashConfigured()}
            />
            <IntegrationRow
              label="Administrator authentication"
              description="Single-owner password and signed session cookie."
              configured={isAuthConfigured()}
            />
            <IntegrationRow
              label="Worker secret"
              description="Protects the internal worker route."
              configured={isWorkerConfigured()}
            />
          </div>
          <p className="flex items-start gap-2 border-t border-border bg-zinc-50/70 px-5 py-3 text-xs text-muted">
            <Info className="mt-0.5 size-3.5 shrink-0" aria-hidden />
            Only the presence of each variable is shown. Secret values are never
            rendered.
          </p>
        </section>

        <section className="overflow-hidden rounded-xl border border-border bg-surface">
          <div className="border-b border-border px-5 py-4">
            <h2 className="text-sm font-semibold text-zinc-900">
              Database connection
            </h2>
          </div>
          <div className="px-5 py-4">
            {databaseCheck === null ? (
              <p className="text-sm text-muted">
                Set <code className="font-mono">DATABASE_URL</code> to test the
                connection.
              </p>
            ) : databaseCheck.ok ? (
              <p className="flex items-center gap-2 text-sm text-emerald-700">
                <CircleCheck className="size-4" aria-hidden />
                Connected. Migrations can be applied with{" "}
                <code className="font-mono text-xs">npm run db:migrate</code>.
              </p>
            ) : (
              <div className="text-sm text-red-700">
                <p className="flex items-center gap-2 font-medium">
                  <CircleX className="size-4" aria-hidden />
                  Connection failed
                </p>
                <pre className="mt-2 overflow-x-auto rounded-lg bg-red-50 px-3 py-2 font-mono text-xs text-red-800">
                  <code>{databaseCheck.message}</code>
                </pre>
              </div>
            )}
          </div>
        </section>

        <section className="overflow-hidden rounded-xl border border-border bg-surface">
          <div className="border-b border-border px-5 py-4">
            <h2 className="text-sm font-semibold text-zinc-900">
              Runtime configuration
            </h2>
          </div>
          <dl className="divide-y divide-border">
            <ConfigRow label="App base URL" value={env.APP_BASE_URL} />
            <ConfigRow label="LLM model" value={env.LLM_MODEL} />
            <ConfigRow label="LLM endpoint" value={env.LLM_BASE_URL} />
            <ConfigRow
              label="Company batch size"
              value={String(env.AI_COMPANY_BATCH_SIZE)}
            />
            <ConfigRow
              label="Title batch size"
              value={String(env.AI_TITLE_BATCH_SIZE)}
            />
            <ConfigRow
              label="AI concurrency"
              value={String(env.AI_CONCURRENCY)}
            />
            <ConfigRow
              label="CSV upload limit"
              value={`${env.MAX_CSV_MB} MB`}
            />
            <ConfigRow
              label="PDF upload limit"
              value={`${env.MAX_PDF_MB} MB`}
            />
            <ConfigRow
              label="Worker time budget"
              value={`${env.WORKER_TIME_BUDGET_MS} ms`}
            />
          </dl>
        </section>
      </div>
    </>
  );
}
