import { Megaphone, Plus } from "lucide-react";
import Link from "next/link";

import { CampaignTable } from "@/components/campaigns/campaign-table";
import { DatabaseSetupNotice } from "@/components/campaigns/database-setup-notice";
import { PageHeader } from "@/components/layout/page-header";
import { buttonClassName } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { isDatabaseConfigured } from "@/lib/env";
import { requirePageSession } from "@/server/auth/session";
import type { CampaignSummary } from "@/server/db/queries/campaigns";
import { listCampaigns } from "@/server/db/queries/campaigns";

export const dynamic = "force-dynamic";

export const metadata = { title: "Campaigns" };

const CREATE_LINK = (
  <Link href="/campaigns/new" className={buttonClassName()}>
    <Plus className="size-4" aria-hidden />
    Create campaign
  </Link>
);

export default async function CampaignsPage() {
  await requirePageSession();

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
            <code>
              {error instanceof Error ? error.message : "Unknown error"}
            </code>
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
        actions={CREATE_LINK}
      />

      {campaigns.length === 0 ? (
        <EmptyState
          icon={Megaphone}
          title="No campaigns yet"
          description="Create a campaign to upload a leads CSV and an ICP PDF. Files are stored securely and listed on the campaign's Files tab."
          action={CREATE_LINK}
        />
      ) : (
        <CampaignTable campaigns={campaigns} />
      )}
    </>
  );
}
