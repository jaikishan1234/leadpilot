import clsx from "clsx";

import type { Campaign } from "@/server/db/schema";

const STATUS_STYLES: Record<Campaign["status"], string> = {
  draft: "bg-zinc-100 text-zinc-700 ring-zinc-200",
  processing: "bg-blue-50 text-blue-700 ring-blue-200",
  ready: "bg-indigo-50 text-indigo-700 ring-indigo-200",
  queued: "bg-amber-50 text-amber-700 ring-amber-200",
  paused: "bg-orange-50 text-orange-700 ring-orange-200",
  completed: "bg-emerald-50 text-emerald-700 ring-emerald-200",
  failed: "bg-red-50 text-red-700 ring-red-200",
};

const STATUS_LABELS: Record<Campaign["status"], string> = {
  draft: "Draft",
  processing: "Processing",
  ready: "Ready",
  queued: "Queued",
  paused: "Paused",
  completed: "Completed",
  failed: "Failed",
};

export function CampaignStatusBadge({
  status,
}: {
  status: Campaign["status"];
}) {
  return (
    <span
      className={clsx(
        "inline-flex items-center rounded-full px-2 py-0.5 text-xs font-medium ring-1 ring-inset",
        STATUS_STYLES[status],
      )}
    >
      {STATUS_LABELS[status]}
    </span>
  );
}
