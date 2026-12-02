import {
  CheckCircle2,
  FileText,
  Info,
  Upload,
} from "lucide-react";
import Link from "next/link";
import { notFound } from "next/navigation";

import { StatCard } from "@/components/campaigns/stat-card";
import { Alert } from "@/components/ui/alert";
import { buttonClassName } from "@/components/ui/button";
import { formatNumber } from "@/lib/format";
import { getCampaignWithFiles } from "@/server/db/queries/files";

export const dynamic = "force-dynamic";

export const metadata = { title: "Overview" };

function ReadinessRow({
  label,
  uploaded,
  fileName,
}: {
  label: string;
  uploaded: boolean;
  fileName?: string;
}) {
  return (
    <li className="flex items-start gap-3">
      <span
        className={
          uploaded
            ? "mt-0.5 grid size-7 shrink-0 place-items-center rounded-full bg-emerald-50 text-emerald-600"
            : "mt-0.5 grid size-7 shrink-0 place-items-center rounded-full bg-zinc-100 text-zinc-500"
        }
      >
        {uploaded ? (
          <CheckCircle2 className="size-3.5" aria-hidden />
        ) : (
          <FileText className="size-3.5" aria-hidden />
        )}
      </span>
      <div className="min-w-0">
        <p className="text-sm font-medium text-zinc-900">{label}</p>
        <p className="mt-0.5 truncate text-xs text-muted">
          {uploaded ? fileName : "Not uploaded yet"}
        </p>
      </div>
    </li>
  );
}

export default async function CampaignOverviewPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ created?: string }>;
}) {
  const { id } = await params;
  const { created } = await searchParams;

  const result = await getCampaignWithFiles(id);
  if (!result) notFound();

  const { campaign, files } = result;
  const csv = files.find((file) => file.kind === "csv");
  const icp = files.find((file) => file.kind === "icp");
  const inputsReady = Boolean(csv && icp);

  return (
    <div className="space-y-6">
      {created === "1" ? (
        <Alert tone="success" title="Campaign created">
          Both files are uploaded and verified. CSV preprocessing and AI
          qualification are not implemented in this build yet.
        </Alert>
      ) : null}

      {campaign.lastError ? (
        <Alert tone="error" title="Last processing error">
          {campaign.lastError}
        </Alert>
      ) : null}

      <section>
        <h2 className="text-sm font-semibold text-zinc-900">Summary</h2>
        <div className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <StatCard label="Total imported" value={campaign.totalImported} />
          <StatCard label="After cleaning" value={campaign.afterCleaning} />
          <StatCard label="Company fit" value={campaign.companyFit} />
          <StatCard label="Title fit" value={campaign.titleFit} />
          <StatCard
            label="Personal-email drops"
            value={campaign.personalEmailDropped}
          />
          <StatCard
            label="Domain-mismatch drops"
            value={campaign.domainMismatchDropped}
          />
          <StatCard
            label="Final qualified"
            value={campaign.finalQualified}
            hint="After post-fit checks"
          />
          <StatCard
            label="AI errors"
            value={campaign.aiErrors}
            hint="Retried or failed rows"
          />
        </div>
        <p className="mt-3 flex items-start gap-1.5 text-xs text-muted">
          <Info className="mt-0.5 size-3.5 shrink-0" aria-hidden />
          <span>
            These counters come from the campaign record. They stay at zero
            until the import and qualification pipeline runs in later phases.
          </span>
        </p>
      </section>

      <div className="grid gap-4 lg:grid-cols-2">
        <section className="rounded-xl border border-border bg-surface p-5">
          <div className="flex items-start justify-between gap-3">
            <div>
              <h2 className="text-sm font-semibold text-zinc-900">
                Input files
              </h2>
              <p className="mt-1 text-xs text-muted">
                Both the leads CSV and the ICP PDF are required.
              </p>
            </div>
            <Link
              href={`/campaigns/${campaign.id}/files`}
              className={buttonClassName({ variant: "secondary", size: "sm" })}
            >
              <Upload className="size-3.5" aria-hidden />
              Manage files
            </Link>
          </div>

          <ul className="mt-4 space-y-4">
            <ReadinessRow
              label="Leads CSV"
              uploaded={Boolean(csv)}
              fileName={csv?.fileName}
            />
            <ReadinessRow
              label="ICP PDF"
              uploaded={Boolean(icp)}
              fileName={icp?.fileName}
            />
          </ul>

          <p className="mt-4 rounded-lg bg-zinc-50 px-3 py-2 text-xs text-muted">
            {inputsReady
              ? "Both inputs are ready. Preprocessing will run in Phase 3."
              : "Upload the missing file to complete the campaign inputs."}
          </p>
        </section>

        <section className="rounded-xl border border-border bg-surface p-5">
          <h2 className="text-sm font-semibold text-zinc-900">
            Processing breakdown
          </h2>
          <p className="mt-1 text-xs text-muted">
            Row-level reasons recorded by the import and classification stages.
          </p>

          <dl className="mt-4 grid grid-cols-2 gap-x-4 gap-y-3 text-sm">
            <div>
              <dt className="text-xs text-muted">Blank emails</dt>
              <dd className="mt-0.5 font-medium tabular-nums text-zinc-900">
                {formatNumber(campaign.blankEmails)}
              </dd>
            </div>
            <div>
              <dt className="text-xs text-muted">Malformed emails</dt>
              <dd className="mt-0.5 font-medium tabular-nums text-zinc-900">
                {formatNumber(campaign.malformedEmails)}
              </dd>
            </div>
            <div>
              <dt className="text-xs text-muted">Duplicate emails</dt>
              <dd className="mt-0.5 font-medium tabular-nums text-zinc-900">
                {formatNumber(campaign.duplicateEmails)}
              </dd>
            </div>
            <div>
              <dt className="text-xs text-muted">Parse errors</dt>
              <dd className="mt-0.5 font-medium tabular-nums text-zinc-900">
                {formatNumber(campaign.parseErrors)}
              </dd>
            </div>
            <div>
              <dt className="text-xs text-muted">Company no-fit</dt>
              <dd className="mt-0.5 font-medium tabular-nums text-zinc-900">
                {formatNumber(campaign.companyNoFit)}
              </dd>
            </div>
            <div>
              <dt className="text-xs text-muted">Title no-fit</dt>
              <dd className="mt-0.5 font-medium tabular-nums text-zinc-900">
                {formatNumber(campaign.titleNoFit)}
              </dd>
            </div>
          </dl>

          <p className="mt-4 flex items-start gap-1.5 text-xs text-muted">
            <Info className="mt-0.5 size-3.5 shrink-0" aria-hidden />
            <span>
              Populated after CSV import, company fit, and title fit run in
              later phases. No values are fabricated.
            </span>
          </p>
        </section>
      </div>
    </div>
  );
}
