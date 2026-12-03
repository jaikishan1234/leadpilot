import "server-only";

import { desc, eq } from "drizzle-orm";

import { acquireCampaignLockAndAssertNoActiveJob } from "./advisory-lock.ts";
import { getDb } from "../client.ts";
import {
  campaignFiles,
  campaigns,
  processingEvents,
  type Campaign,
} from "../schema.ts";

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

export interface CampaignIcpUpdate {
  icpText: string;
  icpData: Record<string, unknown>;
  targetSegment: string | null;
  icpWarnings: string[];
  companyPrompt?: string;
  titlePrompt?: string;
  promptHash?: string;
  promptVersion?: number;
  promptsDirty?: boolean;
}

/** Persist extracted ICP data and, optionally, freshly generated prompts. */
export async function updateCampaignIcp(
  campaignId: string,
  input: CampaignIcpUpdate,
): Promise<Campaign | null> {
  const db = getDb();

  return db.transaction(async (tx) => {
    // Acquire a transaction-scoped campaign advisory lock and assert no active
    // job exists before persisting ICP data, so ICP extraction cannot race
    // with job startup or overwrite results mid-run.
    await acquireCampaignLockAndAssertNoActiveJob(tx, campaignId);

    const [campaign] = await tx
      .update(campaigns)
      .set({
        icpText: input.icpText,
        icpData: input.icpData,
        targetSegment: input.targetSegment,
        icpWarnings: input.icpWarnings,
        ...(input.companyPrompt !== undefined
          ? { companyPrompt: input.companyPrompt }
          : {}),
        ...(input.titlePrompt !== undefined
          ? { titlePrompt: input.titlePrompt }
          : {}),
        ...(input.promptHash !== undefined
          ? { promptHash: input.promptHash }
          : {}),
        ...(input.promptVersion !== undefined
          ? { promptVersion: input.promptVersion }
          : {}),
        ...(input.promptsDirty !== undefined
          ? { promptsDirty: input.promptsDirty }
          : {}),
        updatedAt: new Date(),
      })
      .where(eq(campaigns.id, campaignId))
      .returning();

    return campaign ?? null;
  });
}

export interface CampaignPromptUpdate {
  companyPrompt: string;
  titlePrompt: string;
  promptHash: string;
  promptVersion: number;
  promptsDirty: boolean;
}

/** Persist edited prompt bodies and their new version/hash. */
export async function updateCampaignPrompts(
  campaignId: string,
  input: CampaignPromptUpdate,
): Promise<Campaign | null> {
  const db = getDb();

  const [campaign] = await db
    .update(campaigns)
    .set({
      companyPrompt: input.companyPrompt,
      titlePrompt: input.titlePrompt,
      promptHash: input.promptHash,
      promptVersion: input.promptVersion,
      promptsDirty: input.promptsDirty,
      updatedAt: new Date(),
    })
    .where(eq(campaigns.id, campaignId))
    .returning();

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
