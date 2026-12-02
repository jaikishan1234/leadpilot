import { Megaphone } from "lucide-react";

import { CampaignTable } from "@/components/campaigns/campaign-table";
import { DatabaseSetupNotice } from "@/components/campaigns/database-setup-notice";
import { PageHeader } from "@/components/layout/page-header";
import { isDatabaseConfigured } from "@/lib/env";
import type { CampaignSummary } from "@/server/db/queries/campaigns";
import { listCampaigns } from "@/server/db/queries/campaigns";

export const dynamic = "force-dynamic";

export const metadata = { title: "Campaigns" };

export default async function CampaignsPage() {
  if (!isDatabaseConfigured()) {
    return (
      <>
        <PageHeader
          title="Campaigns"
          description="Upload a lead list and an ICP, then qualify companies and titles."
        />
        <DatabaseSetupNotice />
      </>
    );
  }

  let campaigns: CampaignSummary[];
  try {
    campaigns = await listCampaigns();
  } catch (error) {
    console.error("Failed to list campaigns", error);
    return (
      <>
        <PageHeader
          title="Campaigns"
          description="Upload a lead list and an ICP, then qualify companies and titles."
        />
        <div className="rounded-xl border border-red-200 bg-red-50 p-6">
          <h2 className="text-base font-semibold text-red-900">
            Could not reach the database
          </h2>
          <p className="mt-1 text-sm text-red-800">
            Check that Neon is running, the connection strings are correct, and
            migrations have been applied.
          </p>
          <pre className="mt-3 overflow-x-auto rounded-lg bg-red-950/5 px-3 py-2 font-mono text-xs text-red-900">
            <code>{error instanceof Error ? error.message : "Unknown error"}</code>
          </pre>
        </div>
      </>
    );
  }

  return (
    <>
      <PageHeader
        title="Campaigns"
        description="Upload a lead list and an ICP, then qualify companies and titles."
      />

      {campaigns.length === 0 ? (
        <div className="rounded-xl border border-dashed border-zinc-300 bg-surface px-6 py-16 text-center">
          <span className="mx-auto grid size-12 place-items-center rounded-full bg-zinc-100 text-zinc-500">
            <Megaphone className="size-5" aria-hidden />
          </span>
          <h2 className="mt-4 text-base font-semibold text-zinc-900">
            No campaigns yet
          </h2>
          <p className="mx-auto mt-1 max-w-md text-sm text-muted">
            The campaign creation flow is part of Phase 2. Once it lands, every
            campaign will appear here with its processing status and qualified
            lead count.
          </p>
        </div>
      ) : (
        <CampaignTable campaigns={campaigns} />
      )}
    </>
  );
}
