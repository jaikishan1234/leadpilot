import { ArrowLeft } from "lucide-react";
import Link from "next/link";
import { notFound } from "next/navigation";
import type { ReactNode } from "react";

import { CampaignStatusBadge } from "@/components/campaigns/campaign-status-badge";
import { CampaignTabs } from "@/components/campaigns/campaign-tabs";
import { DatabaseSetupNotice } from "@/components/campaigns/database-setup-notice";
import { DeleteCampaignButton } from "@/components/campaigns/delete-campaign-button";
import { PageHeader } from "@/components/layout/page-header";
import { formatStage } from "@/lib/campaign-labels";
import { formatDateTime } from "@/lib/format";
import { isDatabaseConfigured } from "@/lib/env";
import { requirePageSession } from "@/server/auth/session";
import { getCampaignById } from "@/server/db/queries/campaigns";
import type { Campaign } from "@/server/db/schema";
import { campaignIdSchema } from "@/server/validation/campaign";

export const dynamic = "force-dynamic";

export const metadata = { title: "Campaign" };

export default async function CampaignLayout({
  children,
  params,
}: {
  children: ReactNode;
  params: Promise<{ id: string }>;
}) {
  await requirePageSession();

  const { id } = await params;

  if (!isDatabaseConfigured()) {
    return (
      <>
        <PageHeader
          title="Campaign"
          description="Connect the database to view this campaign."
        />
        <DatabaseSetupNotice />
      </>
    );
  }

  const parsed = campaignIdSchema.safeParse(id);
  if (!parsed.success) notFound();

  let campaign: Campaign | null;
  try {
    campaign = await getCampaignById(parsed.data);
  } catch (error) {
    console.error(
      "Failed to load campaign:",
      error instanceof Error ? error.message : "Unknown error",
    );
    return (
      <>
        <Link
          href="/campaigns"
          className="mb-4 inline-flex items-center gap-1.5 text-sm text-muted hover:text-zinc-900"
        >
          <ArrowLeft className="size-3.5" aria-hidden />
          All campaigns
        </Link>
        <div className="rounded-xl border border-red-200 bg-red-50 p-6">
          <h1 className="text-base font-semibold text-red-900">
            Could not load this campaign
          </h1>
          <p className="mt-1 text-sm text-red-800">
            Check that Neon is running and the migration has been applied, then
            reload the page.
          </p>
        </div>
      </>
    );
  }

  if (!campaign) notFound();

  return (
    <>
      <Link
        href="/campaigns"
        className="mb-4 inline-flex items-center gap-1.5 text-sm text-muted hover:text-zinc-900"
      >
        <ArrowLeft className="size-3.5" aria-hidden />
        All campaigns
      </Link>

      <div className="mb-5 flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2.5">
            <h1 className="truncate text-2xl font-semibold tracking-tight text-zinc-900">
              {campaign.name}
            </h1>
            <CampaignStatusBadge status={campaign.status} />
          </div>
          <p className="mt-1 text-sm text-muted">
            Created {formatDateTime(campaign.createdAt)} · Stage:{" "}
            {formatStage(campaign.stage)}
          </p>
        </div>

        <DeleteCampaignButton
          campaignId={campaign.id}
          campaignName={campaign.name}
        />
      </div>

      <CampaignTabs campaignId={campaign.id} />

      <div className="mt-6">{children}</div>
    </>
  );
}
