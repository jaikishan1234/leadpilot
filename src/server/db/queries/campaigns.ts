import "server-only";

import { desc } from "drizzle-orm";

import { getDb } from "../client";
import { campaigns } from "../schema";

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
