import "server-only";

import { and, eq, or } from "drizzle-orm";

import { getDb } from "../client.ts";
import { aiCache, type AiCacheEntry, type NewAiCacheEntry } from "../schema.ts";

export interface CacheLookupItem {
  /** Stable entity key (company key or title key). */
  key: string;
  /** Hash of the exact payload sent for this entity. */
  inputHash: string;
}

export interface CacheScope {
  stage: string;
  /** Stage-specific prompt hash (already includes model, ICP, and schema). */
  promptHash: string;
  /** Exact model ID. Kept explicit so a model switch never reuses a result. */
  model: string;
}

/**
 * Look up cached classifications for a batch.
 *
 * The exact model is part of the filter even though it is also folded into the
 * prompt hash. Two independent guards are intentional: a future prompt-hash
 * change must not silently make a model switch reuse incompatible results.
 */
export async function getCachedClassifications(
  scope: CacheScope,
  items: CacheLookupItem[],
): Promise<Map<string, AiCacheEntry>> {
  const result = new Map<string, AiCacheEntry>();
  if (items.length === 0) return result;

  const db = getDb();
  const pairs = items.map((item) =>
    and(
      eq(aiCache.inputKey, item.key),
      eq(aiCache.inputHash, item.inputHash),
    ),
  );

  const rows = await db
    .select()
    .from(aiCache)
    .where(
      and(
        eq(aiCache.stage, scope.stage),
        eq(aiCache.promptHash, scope.promptHash),
        eq(aiCache.model, scope.model),
        or(...pairs),
      ),
    );

  for (const row of rows) {
    result.set(row.inputKey, row);
  }

  return result;
}

/**
 * Store fresh classifications. The unique index already identifies the exact
 * input, so a conflict means another worker stored the identical result; it is
 * safe to keep the existing row.
 */
export async function storeClassifications(
  entries: NewAiCacheEntry[],
): Promise<void> {
  if (entries.length === 0) return;

  const db = getDb();

  await db
    .insert(aiCache)
    .values(entries)
    .onConflictDoNothing({
      target: [
        aiCache.stage,
        aiCache.promptHash,
        aiCache.inputKey,
        aiCache.inputHash,
      ],
    });
}

/**
 * Delete cache rows for a campaign. Not used by the normal re-run flow: the
 * cache is cross-campaign by design and keyed by exact inputs. Exposed for a
 * future explicit "clear AI cache" action.
 */
export async function deleteCampaignCache(campaignId: string): Promise<void> {
  const db = getDb();
  await db.delete(aiCache).where(eq(aiCache.campaignId, campaignId));
}
