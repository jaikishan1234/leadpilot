import { Users } from "lucide-react";
import { notFound } from "next/navigation";

import { Alert } from "@/components/ui/alert";
import { EmptyState } from "@/components/ui/empty-state";
import { formatNumber } from "@/lib/format";
import { getCampaignWithFiles } from "@/server/db/queries/files";

export const dynamic = "force-dynamic";

export const metadata = { title: "Leads" };

export default async function CampaignLeadsPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const result = await getCampaignWithFiles(id);
  if (!result) notFound();

  const { campaign, files } = result;
  const csv = files.find((file) => file.kind === "csv");

  return (
    <div className="space-y-4">
      {!csv ? (
        <Alert tone="warning" title="No leads CSV uploaded">
          Upload the leads CSV on the Files tab before importing leads.
        </Alert>
      ) : null}

      {campaign.totalImported > 0 ? (
        <Alert tone="info" title="Leads are stored, but this table is not ready">
          The campaign reports {formatNumber(campaign.totalImported)} imported
          leads. Filtering, pagination, and CSV export arrive with the leads
          phase; no rows are displayed here yet.
        </Alert>
      ) : (
        <EmptyState
          icon={Users}
          title="No leads imported yet"
          description="CSV parsing, cleaning, deduplication, and lead storage run in Phase 3. Once that pipeline exists, this tab will show filters, a paginated leads table, and CSV export."
        />
      )}

      <p className="text-xs text-muted">
        No placeholder rows or fabricated counts are shown. The numbers on this
        page come from the campaign record and stay at zero until processing
        runs.
      </p>
    </div>
  );
}
