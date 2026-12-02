import { ChevronRight } from "lucide-react";
import Link from "next/link";

import { CampaignStatusBadge } from "@/components/campaigns/campaign-status-badge";
import { formatDate } from "@/lib/format";
import type { CampaignSummary } from "@/server/db/queries/campaigns";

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
                className="border-b border-border transition-colors last:border-0 hover:bg-zinc-50/70"
              >
                <td className="px-5 py-3.5">
                  <Link
                    href={`/campaigns/${campaign.id}`}
                    aria-label={`Open ${campaign.name}`}
                    className="group inline-flex items-center gap-1 font-medium text-zinc-900 hover:text-zinc-700"
                  >
                    {campaign.name}
                    <ChevronRight
                      className="size-3.5 text-zinc-400 opacity-0 transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100"
                      aria-hidden
                    />
                  </Link>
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
