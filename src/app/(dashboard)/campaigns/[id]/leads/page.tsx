import Link from "next/link";
import { notFound } from "next/navigation";

import { Alert } from "@/components/ui/alert";
import { buttonClassName } from "@/components/ui/button";
import { formatNumber } from "@/lib/format";
import { requirePageSession } from "@/server/auth/session";
import { listLeads } from "@/server/db/queries/leads";
import { getCampaignWithFiles } from "@/server/db/queries/files";

export const dynamic = "force-dynamic";

export const metadata = { title: "Leads" };

const DEFAULT_PAGE_SIZE = 25;

const LEAD_STATUSES = [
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
] as const;

type LeadStatus = (typeof LEAD_STATUSES)[number];

const STATUS_LABELS: Record<LeadStatus, string> = {
  imported: "Imported",
  company_fit: "Company fit",
  company_no_fit: "Company no-fit",
  title_fit: "Title fit",
  title_no_fit: "Title no-fit",
  qualified: "Qualified",
  dropped_personal_email: "Dropped: personal email",
  dropped_domain_mismatch: "Dropped: domain mismatch",
  dropped_domain_unverifiable: "Dropped: domain unverifiable",
  error: "Error",
};

function parseFit(value: string | undefined): "fit" | "no_fit" | undefined {
  return value === "fit" || value === "no_fit" ? value : undefined;
}

function parseStatus(value: string | undefined): LeadStatus | undefined {
  return LEAD_STATUSES.includes(value as LeadStatus)
    ? (value as LeadStatus)
    : undefined;
}

function FitBadge({ value }: { value: string | null }) {
  if (!value) {
    return <span className="text-xs text-muted">—</span>;
  }

  const tone =
    value === "fit"
      ? "border-emerald-200 bg-emerald-50 text-emerald-700"
      : value === "no_fit"
        ? "border-red-200 bg-red-50 text-red-700"
        : "border-zinc-200 bg-zinc-50 text-zinc-600";

  return (
    <span
      className={`inline-flex items-center rounded-full border px-2 py-0.5 text-[11px] font-medium ${tone}`}
    >
      {value === "fit" ? "Fit" : value === "no_fit" ? "No fit" : value}
    </span>
  );
}

function StatusBadge({ status }: { status: LeadStatus | string }) {
  const label = STATUS_LABELS[status as LeadStatus] ?? status;
  const tone =
    status === "qualified"
      ? "border-emerald-200 bg-emerald-50 text-emerald-800"
      : status === "error"
        ? "border-red-200 bg-red-50 text-red-800"
        : status.startsWith("dropped")
          ? "border-amber-200 bg-amber-50 text-amber-800"
          : status === "company_fit" || status === "title_fit"
            ? "border-blue-200 bg-blue-50 text-blue-800"
            : "border-zinc-200 bg-zinc-50 text-zinc-700";

  return (
    <span
      className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-[11px] font-medium ${tone}`}
    >
      {label}
    </span>
  );
}

export default async function CampaignLeadsPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{
    page?: string;
    pageSize?: string;
    companyFit?: string;
    titleFit?: string;
    status?: string;
    q?: string;
  }>;
}) {
  await requirePageSession();

  const { id } = await params;
  const {
    page = "1",
    pageSize = String(DEFAULT_PAGE_SIZE),
    companyFit,
    titleFit,
    status,
    q,
  } = await searchParams;

  const result = await getCampaignWithFiles(id);
  if (!result) notFound();

  const { campaign, files } = result;
  const csv = files.find((file) => file.kind === "csv");

  if (!csv) {
    return (
      <div className="space-y-4">
        <Alert tone="warning" title="No leads CSV uploaded">
          Upload the leads CSV on the Files tab before importing leads.
        </Alert>
        <p className="text-xs text-muted">
          No placeholder rows are shown. Import the CSV to see lead records
          here.
        </p>
      </div>
    );
  }

  const filters = {
    companyFit: parseFit(companyFit),
    titleFit: parseFit(titleFit),
    status: parseStatus(status),
    q: q?.trim() || undefined,
  };
  const safePageSize = Math.min(
    Math.max(Number(pageSize) || DEFAULT_PAGE_SIZE, 1),
    100,
  );

  // Database/query failures are not swallowed into empty results. They
  // propagate to the Next.js error boundary (error.tsx) so they are
  // distinguishable from a genuinely empty campaign.
  const leadsData = await listLeads({
    campaignId: campaign.id,
    page: Math.max(Number(page) || 1, 1),
    pageSize: safePageSize,
    ...filters,
  });

  function pageLink(targetPage: number): string {
    const query = new URLSearchParams();
    query.set("page", String(targetPage));
    query.set("pageSize", String(safePageSize));
    if (filters.q) query.set("q", filters.q);
    if (filters.companyFit) query.set("companyFit", filters.companyFit);
    if (filters.titleFit) query.set("titleFit", filters.titleFit);
    if (filters.status) query.set("status", filters.status);
    return `/campaigns/${campaign.id}/leads?${query.toString()}`;
  }

  const hasFilters = Boolean(
    filters.q || filters.companyFit || filters.titleFit || filters.status,
  );

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-sm font-semibold text-zinc-900">
            Leads ({formatNumber(leadsData.total)})
          </h2>
          <p className="mt-1 text-xs text-muted">
            {leadsData.total > 0
              ? `Showing page ${leadsData.page} of ${leadsData.totalPages}.`
              : "No leads match the current filters."}
          </p>
        </div>

        <form
          method="get"
          className="flex flex-wrap items-end gap-2"
          action={`/campaigns/${campaign.id}/leads`}
        >
          <input type="hidden" name="pageSize" value={safePageSize} />
          <label className="flex flex-col gap-1 text-[11px] font-medium text-muted">
            Search
            <input
              name="q"
              placeholder="Email, name, or company"
              defaultValue={filters.q ?? ""}
              className="h-8 w-56 rounded-lg border border-border px-3 text-sm text-zinc-900 focus-visible:outline-none focus-visible:ring-2"
            />
          </label>
          <label className="flex flex-col gap-1 text-[11px] font-medium text-muted">
            Company fit
            <select
              name="companyFit"
              defaultValue={filters.companyFit ?? ""}
              className="h-8 rounded-lg border border-border bg-surface px-2 text-sm text-zinc-900"
            >
              <option value="">All</option>
              <option value="fit">Fit</option>
              <option value="no_fit">No fit</option>
            </select>
          </label>
          <label className="flex flex-col gap-1 text-[11px] font-medium text-muted">
            Title fit
            <select
              name="titleFit"
              defaultValue={filters.titleFit ?? ""}
              className="h-8 rounded-lg border border-border bg-surface px-2 text-sm text-zinc-900"
            >
              <option value="">All</option>
              <option value="fit">Fit</option>
              <option value="no_fit">No fit</option>
            </select>
          </label>
          <label className="flex flex-col gap-1 text-[11px] font-medium text-muted">
            Status
            <select
              name="status"
              defaultValue={filters.status ?? ""}
              className="h-8 rounded-lg border border-border bg-surface px-2 text-sm text-zinc-900"
            >
              <option value="">All</option>
              {LEAD_STATUSES.map((value) => (
                <option key={value} value={value}>
                  {STATUS_LABELS[value]}
                </option>
              ))}
            </select>
          </label>
          <button
            className={buttonClassName({ variant: "secondary", size: "sm" })}
          >
            Apply
          </button>
          {hasFilters ? (
            <Link
              href={`/campaigns/${campaign.id}/leads`}
              className={buttonClassName({ variant: "ghost", size: "sm" })}
            >
              Clear
            </Link>
          ) : null}
        </form>
      </div>

      {leadsData.total === 0 ? (
        <Alert
          tone="info"
          title={hasFilters ? "No leads match these filters" : "No leads imported yet"}
        >
          {hasFilters
            ? "Clear or adjust the filters to see imported leads."
            : "CSV parsing, cleaning, and lead storage have not run for this campaign. Start the import on the Overview tab."}
        </Alert>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[1100px] border-collapse text-left">
            <thead>
              <tr className="border-b border-border">
                <th className="pb-3 text-xs uppercase tracking-wider text-muted">
                  Row
                </th>
                <th className="pb-3 text-xs uppercase tracking-wider text-muted">
                  Email
                </th>
                <th className="pb-3 text-xs uppercase tracking-wider text-muted">
                  Name
                </th>
                <th className="pb-3 text-xs uppercase tracking-wider text-muted">
                  Title
                </th>
                <th className="pb-3 text-xs uppercase tracking-wider text-muted">
                  Company
                </th>
                <th className="pb-3 text-xs uppercase tracking-wider text-muted">
                  Company fit
                </th>
                <th className="pb-3 text-xs uppercase tracking-wider text-muted">
                  Title fit
                </th>
                <th className="pb-3 text-xs uppercase tracking-wider text-muted">
                  Status
                </th>
                <th className="pb-3 text-xs uppercase tracking-wider text-muted">
                  Why
                </th>
              </tr>
            </thead>
            <tbody>
              {leadsData.leads.map((lead) => (
                <tr
                  key={lead.id}
                  className="border-b border-border align-top hover:bg-zinc-50"
                >
                  <td className="py-3 text-xs tabular-nums text-muted">
                    {lead.rowNumber}
                  </td>
                  <td className="py-3 text-xs text-zinc-900">
                    {lead.emailOriginal ?? "—"}
                  </td>
                  <td className="py-3 text-xs text-zinc-900">
                    {lead.cleanedFullName ?? lead.fullName ?? lead.firstName ?? "—"}
                  </td>
                  <td className="py-3 text-xs text-zinc-600">
                    {lead.title ?? "—"}
                  </td>
                  <td className="py-3 text-xs text-zinc-600">
                    {lead.cleanedCompanyName ?? lead.companyName ?? "—"}
                    {lead.companyDomain ? (
                      <span className="mt-0.5 block text-[11px] text-muted">
                        {lead.companyDomain}
                      </span>
                    ) : null}
                  </td>
                  <td className="py-3">
                    <FitBadge value={lead.companyFit} />
                  </td>
                  <td className="py-3">
                    <FitBadge value={lead.titleFit} />
                  </td>
                  <td className="py-3">
                    <StatusBadge status={lead.status} />
                  </td>
                  <td className="max-w-[22rem] py-3 text-[11px] leading-relaxed text-muted">
                    {lead.domainMatchReason ? (
                      <p
                        className="truncate"
                        title={lead.domainMatchReason}
                      >
                        Domain: {lead.domainMatchReason}
                      </p>
                    ) : null}
                    {lead.companyFitReason ? (
                      <p
                        className="truncate"
                        title={lead.companyFitReason}
                      >
                        Company: {lead.companyFitReason}
                      </p>
                    ) : null}
                    {lead.titleFitReason ? (
                      <p
                        className="truncate"
                        title={lead.titleFitReason}
                      >
                        Title: {lead.titleFitReason}
                      </p>
                    ) : null}
                    {!lead.domainMatchReason &&
                    !lead.companyFitReason &&
                    !lead.titleFitReason
                      ? "—"
                      : null}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {leadsData.total > 0 ? (
        <div className="flex items-center justify-between gap-4 text-xs">
          <div className="flex items-center gap-2 text-muted">
            Showing{" "}
            <b>
              {(leadsData.page - 1) * leadsData.pageSize + 1} to{" "}
              {Math.min(leadsData.page * leadsData.pageSize, leadsData.total)}
            </b>{" "}
            of <b>{formatNumber(leadsData.total)}</b> leads
          </div>
          <div className="flex items-center gap-1">
            {leadsData.page > 1 ? (
              <Link
                href={pageLink(leadsData.page - 1)}
                className={buttonClassName({ variant: "secondary", size: "sm" })}
              >
                Prev
              </Link>
            ) : (
              <span
                className={buttonClassName({
                  variant: "secondary",
                  size: "sm",
                  className: "pointer-events-none opacity-50",
                })}
              >
                Prev
              </span>
            )}
            {leadsData.page < leadsData.totalPages ? (
              <Link
                href={pageLink(leadsData.page + 1)}
                className={buttonClassName({ variant: "secondary", size: "sm" })}
              >
                Next
              </Link>
            ) : (
              <span
                className={buttonClassName({
                  variant: "secondary",
                  size: "sm",
                  className: "pointer-events-none opacity-50",
                })}
              >
                Next
              </span>
            )}
          </div>
        </div>
      ) : null}
    </div>
  );
}
