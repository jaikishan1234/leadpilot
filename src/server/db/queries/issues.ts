import "server-only";

import { and, count, desc, eq } from "drizzle-orm";

import { getDb } from "../client";
import {
  leadIssues,
  type LeadIssue,
  type NewLeadIssue,
} from "../schema";

export interface InsertIssuesResult {
  inserted: number;
  skipped: number;
}

/**
 * Inserts lead issues in batches using ON CONFLICT DO NOTHING for idempotency.
 * The unique constraint on (campaign_id, row_number, reason) prevents duplicates.
 */
export async function insertIssues(
  campaignId: string,
  issuesToInsert: NewLeadIssue[],
  batchSize = 500,
): Promise<InsertIssuesResult> {
  const db = getDb();
  let inserted = 0;
  let skipped = 0;

  for (let offset = 0; offset < issuesToInsert.length; offset += batchSize) {
    const batch = issuesToInsert.slice(offset, offset + batchSize);
    if (batch.length === 0) continue;

    const result = await db
      .insert(leadIssues)
      .values(batch)
      .onConflictDoNothing({
        target: [
          leadIssues.campaignId,
          leadIssues.rowNumber,
          leadIssues.reason,
        ],
      })
      .returning({ id: leadIssues.id });

    inserted += result.length;
    skipped += batch.length - result.length;
  }

  return { inserted, skipped };
}

/**
 * Query options for listing lead issues.
 */
export interface ListIssuesOptions {
  campaignId: string;
  page?: number;
  pageSize?: number;
  reason?: (typeof leadIssues.$inferSelect)["reason"];
}

/**
 * Paginated lead issues listing with optional reason filter.
 */
export interface ListIssuesResult {
  issues: LeadIssue[];
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
}

export async function listIssues(
  options: ListIssuesOptions,
): Promise<ListIssuesResult> {
  const db = getDb();
  const page = Math.max(options.page ?? 1, 1);
  const pageSize = Math.min(Math.max(options.pageSize ?? 50, 1), 100);
  const offset = (page - 1) * pageSize;

  const conditions = [eq(leadIssues.campaignId, options.campaignId)];

  if (options.reason) {
    conditions.push(eq(leadIssues.reason, options.reason));
  }

  const [data, [{ totalCount }]] = await Promise.all([
    db
      .select()
      .from(leadIssues)
      .where(and(...conditions))
      .orderBy(desc(leadIssues.createdAt))
      .limit(pageSize)
      .offset(offset),
    db
      .select({ totalCount: count() })
      .from(leadIssues)
      .where(and(...conditions)),
  ]);

  const total = Number(totalCount);
  const totalPages = Math.ceil(total / pageSize);

  return {
    issues: data,
    total,
    page,
    pageSize,
    totalPages,
  };
}

export async function getIssuesCountByReason(
  campaignId: string,
): Promise<Record<string, number>> {
  const db = getDb();

  const rows = await db
    .select({ reason: leadIssues.reason, count: count() })
    .from(leadIssues)
    .where(eq(leadIssues.campaignId, campaignId))
    .groupBy(leadIssues.reason);

  const result: Record<string, number> = {};
  for (const row of rows) {
    result[row.reason ?? "unknown"] = Number(row.count);
  }
  return result;
}

export async function deleteIssuesForCampaign(
  campaignId: string,
): Promise<{ deleted: number }> {
  const db = getDb();

  const result = await db
    .delete(leadIssues)
    .where(eq(leadIssues.campaignId, campaignId))
    .returning({ id: leadIssues.id });

  return { deleted: result.length };
}
