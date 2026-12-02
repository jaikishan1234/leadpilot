import { CampaignStatusBadge } from "@/components/campaigns/campaign-status-badge";
import type { CampaignSummary } from "@/server/db/queries/campaigns";

function formatDate(value: Date): string {
  return new Intl.DateTimeFormat("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
  }).format(value);
}

export function CampaignTable({ campaigns }: { campaigns: CampaignSummary[] }) {
  return (
    <div className="overflow-hidden rounded-xl border border-border bg-surface">
      <div className="overflow-x-auto">
        <table className="w-full min-w-[720px] text-left text-sm">
          <thead>
            <tr className="border-b border-border bg-zinc-50/70 text-xs uppercase tracking-wide text-muted">
              <th scope="col" className="px-5 py-3 font-medium">
                Campaign
              </th>
              <th scope="col" className="px-5 py-3 font-medium">
                Status
              </th>
              <th scope="col" className="px-5 py-3 text-right font-medium">
                Imported
              </th>
              <th scope="col" className="px-5 py-3 text-right font-medium">
                After cleaning
              </th>
              <th scope="col" className="px-5 py-3 text-right font-medium">
                Qualified
              </th>
              <th scope="col" className="px-5 py-3 text-right font-medium">
                Created
              </th>
            </tr>
          </thead>
          <tbody>
            {campaigns.map((campaign) => (
              <tr
                key={campaign.id}
                className="border-b border-border last:border-0"
              >
                <td className="px-5 py-3.5">
                  <span className="font-medium text-zinc-900">
                    {campaign.name}
                  </span>
                </td>
                <td className="px-5 py-3.5">
                  <CampaignStatusBadge status={campaign.status} />
                </td>
                <td className="px-5 py-3.5 text-right tabular-nums text-zinc-700">
                  {campaign.totalImported.toLocaleString("en-US")}
                </td>
                <td className="px-5 py-3.5 text-right tabular-nums text-zinc-700">
                  {campaign.afterCleaning.toLocaleString("en-US")}
                </td>
                <td className="px-5 py-3.5 text-right tabular-nums text-zinc-700">
                  {campaign.finalQualified.toLocaleString("en-US")}
                </td>
                <td className="px-5 py-3.5 text-right text-muted">
                  {formatDate(campaign.createdAt)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
