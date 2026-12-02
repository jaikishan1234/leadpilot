import "server-only";

import { desc, eq } from "drizzle-orm";

import { getDb } from "../client";
import {
  campaignFiles,
  campaigns,
  processingEvents,
  type Campaign,
} from "../schema";

export interface CampaignSummary {
  id: string;
  name: string;
  status: (typeof campaigns.$inferSelect)["status"];
  stage: (typeof campaigns.$inferSelect)["stage"];
  totalImported: number;
  afterCleaning: number;
  finalQualified: number;
  createdAt: Date;
}

export async function listCampaigns(
  limit = 100,
): Promise<CampaignSummary[]> {
  const db = getDb();

  return db
    .select({
      id: campaigns.id,
      name: campaigns.name,
      status: campaigns.status,
      stage: campaigns.stage,
      totalImported: campaigns.totalImported,
      afterCleaning: campaigns.afterCleaning,
      finalQualified: campaigns.finalQualified,
      createdAt: campaigns.createdAt,
    })
    .from(campaigns)
    .orderBy(desc(campaigns.createdAt))
    .limit(limit);
}

export async function getCampaignById(id: string): Promise<Campaign | null> {
  const db = getDb();

  const [campaign] = await db
    .select()
    .from(campaigns)
    .where(eq(campaigns.id, id))
    .limit(1);

  return campaign ?? null;
}

export async function createCampaignRecord(name: string): Promise<Campaign> {
  const db = getDb();

  return db.transaction(async (tx) => {
    const [campaign] = await tx
      .insert(campaigns)
      .values({ name })
      .returning();

    await tx.insert(processingEvents).values({
      campaignId: campaign.id,
      message: "Campaign created",
      metadata: { name },
    });

    return campaign;
  });
}

export interface DeletedCampaign {
  campaign: { id: string; name: string };
  pathnames: string[];
}

/**
 * Deletes the campaign (all dependent rows cascade) and returns the stored file
 * pathnames so the caller can clean up Blob/local storage after the commit.
 */
export async function deleteCampaignRecord(
  id: string,
): Promise<DeletedCampaign | null> {
  const db = getDb();

  return db.transaction(async (tx) => {
    const [campaign] = await tx
      .select({ id: campaigns.id, name: campaigns.name })
      .from(campaigns)
      .where(eq(campaigns.id, id))
      .limit(1);

    if (!campaign) return null;

    const files = await tx
      .select({ pathname: campaignFiles.pathname })
      .from(campaignFiles)
      .where(eq(campaignFiles.campaignId, id));

    await tx.delete(campaigns).where(eq(campaigns.id, id));

    return {
      campaign,
      pathnames: files.map((file) => file.pathname),
    };
  });
}
