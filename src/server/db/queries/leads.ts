import "server-only";

import { and, asc, count, eq, sql } from "drizzle-orm";

import { getDb } from "../client";
import {
  leads,
  type Lead,
  type NewLead,
} from "../schema";

export interface InsertLeadsResult {
  inserted: number;
  skipped: number;
}

/**
 * Inserts leads in batches using ON CONFLICT DO NOTHING for idempotency.
 * The unique constraint on (campaign_id, email_normalized) prevents duplicates.
 */
export async function insertLeads(
  campaignId: string,
  leadsToInsert: NewLead[],
  batchSize = 500,
): Promise<InsertLeadsResult> {
  const db = getDb();
  let inserted = 0;
  let skipped = 0;

  for (let offset = 0; offset < leadsToInsert.length; offset += batchSize) {
    const batch = leadsToInsert.slice(offset, offset + batchSize);
    if (batch.length === 0) continue;

    const result = await db
      .insert(leads)
      .values(batch)
      .onConflictDoNothing({ target: [leads.campaignId, leads.emailNormalized] })
      .returning({ id: leads.id });

    inserted += result.length;
    skipped += batch.length - result.length;
  }

  return { inserted, skipped };
}

/**
 * Query options for listing leads.
 */
export interface ListLeadsOptions {
  campaignId: string;
  page?: number;
  pageSize?: number;
  companyFit?: "fit" | "no_fit";
  titleFit?: "fit" | "no_fit";
  status?: (typeof leads.$inferSelect)["status"];
  q?: string;
}

/**
 * Paginated lead listing with optional filters.
 */
export interface ListLeadsResult {
  leads: Lead[];
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
}

export async function listLeads(options: ListLeadsOptions): Promise<ListLeadsResult> {
  const db = getDb();
  const page = Math.max(options.page ?? 1, 1);
  const pageSize = Math.min(Math.max(options.pageSize ?? 50, 1), 100);
  const offset = (page - 1) * pageSize;

  const conditions = [eq(leads.campaignId, options.campaignId)];

  if (options.companyFit) {
    conditions.push(eq(leads.companyFit, options.companyFit));
  }
  if (options.titleFit) {
    conditions.push(eq(leads.titleFit, options.titleFit));
  }
  if (options.status) {
    conditions.push(eq(leads.status, options.status));
  }
  if (options.q) {
    const term = `%${options.q}%`;
    conditions.push(
      sql`(${leads.emailOriginal} ILIKE ${term}
        OR ${leads.fullName} ILIKE ${term}
        OR ${leads.cleanedFullName} ILIKE ${term}
        OR ${leads.companyName} ILIKE ${term}
        OR ${leads.cleanedCompanyName} ILIKE ${term})`,
    );
  }

  const [data, [{ totalCount }]] = await Promise.all([
    db
      .select()
      .from(leads)
      .where(and(...conditions))
      .orderBy(asc(leads.rowNumber))
      .limit(pageSize)
      .offset(offset),
    db
      .select({ totalCount: count() })
      .from(leads)
      .where(and(...conditions)),
  ]);

  const total = Number(totalCount);
  const totalPages = Math.ceil(total / pageSize);

  return {
    leads: data,
    total,
    page,
    pageSize,
    totalPages,
  };
}

export async function getLeadsCountByStatus(
  campaignId: string,
): Promise<Record<string, number>> {
  const db = getDb();

  const rows = await db
    .select({ status: leads.status, count: count() })
    .from(leads)
    .where(eq(leads.campaignId, campaignId))
    .groupBy(leads.status);

  const result: Record<string, number> = {};
  for (const row of rows) {
    result[row.status ?? "unknown"] = Number(row.count);
  }
  return result;
}

export async function deleteLeadsForCampaign(
  campaignId: string,
): Promise<{ deleted: number }> {
  const db = getDb();

  const result = await db
    .delete(leads)
    .where(eq(leads.campaignId, campaignId))
    .returning({ id: leads.id });

  return { deleted: result.length };
}

export async function getLeadByEmail(
  campaignId: string,
  emailNormalized: string,
): Promise<Lead | null> {
  const db = getDb();

  const [lead] = await db
    .select()
    .from(leads)
    .where(
      and(
        eq(leads.campaignId, campaignId),
        eq(leads.emailNormalized, emailNormalized),
      ),
    )
    .limit(1);

  return lead ?? null;
}
