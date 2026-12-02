import { notFound } from "next/navigation";

import { Alert } from "@/components/ui/alert";
import { buttonClassName } from "@/components/ui/button";
import { formatNumber } from "@/lib/format";
import { listLeads } from "@/server/db/queries/leads";
import { getCampaignWithFiles } from "@/server/db/queries/files";

export const dynamic = "force-dynamic";

export const metadata = { title: "Leads" };

const DEFAULT_PAGE_SIZE = 25;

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

  let leadsData;
  try {
    leadsData = await listLeads({
      campaignId: campaign.id,
      page: Number(page),
      pageSize: Math.min(Math.max(Number(pageSize), 1), 100),
      companyFit: companyFit === "fit" || companyFit === "no_fit" ? companyFit : undefined,
      titleFit: titleFit === "fit" || titleFit === "no_fit" ? titleFit : undefined,
      status: (status ?? undefined) as
        | "imported"
        | "company_fit"
        | "company_no_fit"
        | "title_fit"
        | "title_no_fit"
        | "qualified"
        | "dropped_personal_email"
        | "dropped_domain_mismatch"
        | "dropped_domain_unverifiable"
        | "error"
        | undefined,
      q: q ?? undefined,
    });
  } catch {
    leadsData = { leads: [], total: 0, page: 1, pageSize: DEFAULT_PAGE_SIZE, totalPages: 0 };
  }

  if (leadsData.total === 0) {
    return (
      <div className="space-y-4">
        {!campaign.totalImported ? (
          <Alert tone="info" title="No leads imported yet">
            CSV parsing, cleaning, and lead storage have not run for this
            campaign. Start the import on the Overview tab.
          </Alert>
        ) : (
          <Alert tone="info" title="No leads match the current filters">
            Adjust the filters or clear the search to see imported leads.
          </Alert>
        )}
        <p className="text-xs text-muted">
          No placeholder rows are shown. Import the CSV to see lead records
          here.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2 className="text-sm font-semibold text-zinc-900">
            Leads ({formatNumber(leadsData.total)})
          </h2>
          <p className="mt-1 text-xs text-muted">
            Showing page {leadsData.page} of {leadsData.totalPages}.
          </p>
        </div>
        <form className="flex items-end gap-2">
          <input
            name="q"
            placeholder="Search email, name, or company…"
            defaultValue={q ?? ""}
            className="border border-border rounded-lg px-3 py-1.5 text-sm focus-visible:outline-none focus-visible:ring-2"
          />
          <button
            className={buttonClassName({ variant: "secondary", size: "sm" })}
          >
            Filter
          </button>
        </form>
      </div>

      <table className="w-full text-left border-collapse">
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
              Domain
            </th>
            <th className="pb-3 text-xs uppercase tracking-wider text-muted">
              Status
            </th>
          </tr>
        </thead>
        <tbody>
          {leadsData.leads.map((lead) => (
            <tr key={lead.id} className="border-b border-border hover:bg-zinc-50">
              <td className="py-3 text-xs tabular-nums text-muted">
                {lead.rowNumber}
              </td>
              <td className="py-3 text-xs text-zinc-900">
                {lead.emailOriginal ?? "—"}
              </td>
              <td className="py-3 text-xs text-zinc-900">
                {lead.fullName ?? lead.firstName ?? "—"}
              </td>
              <td className="py-3 text-xs text-zinc-600">
                {lead.title ?? "—"}
              </td>
              <td className="py-3 text-xs text-zinc-600">
                {lead.companyName ?? "—"}
              </td>
              <td className="py-3 text-xs text-zinc-600">
                {lead.companyDomain ?? "—"}
              </td>
              <td className="py-3 text-xs">
                <span
                  className="inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-medium"
                  style={{
                    borderColor:
                      lead.status === "imported"
                        ? "hsl(var(--zinc-300))"
                        : "hsl(var(--emerald-300))",
                    color:
                      lead.status === "imported"
                        ? "hsl(var(--zinc-700))"
                        : "hsl(var(--emerald-700))",
                    backgroundColor:
                      lead.status === "imported"
                        ? "hsl(var(--zinc-100))"
                        : "hsl(var(--emerald-50))",
                  }}
                >
                  {lead.status}
                </span>
              </td>
            </tr>
          ))}
        </tbody>
      </table>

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
          <button
            disabled={leadsData.page <= 1}
            className={buttonClassName({
              variant: "secondary",
              size: "sm",
            })}
          >
            Prev
          </button>
          <button
            disabled={leadsData.page >= leadsData.totalPages}
            className={buttonClassName({
              variant: "secondary",
              size: "sm",
            })}
          >
            Next
          </button>
        </div>
      </div>
    </div>
  );
}
