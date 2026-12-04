#!/usr/bin/env node
/**
 * migrate-blobs-to-private.mjs
 *
 * Standalone, one-off migration script for Phase 6C.
 *
 * Copies existing public Vercel Blob objects into a new private store while
 * the old token is still active. After migration, rows' blob_url values are
 * updated to point at the new private store. pathnames are unchanged, so no
 * database schema change is required.
 *
 * This script must NEVER be run against production data. It is a template
 * for a one-time operational migration.
 *
 * Usage:
 *   node scripts/migrate-blobs-to-private.mjs
 *   node scripts/migrate-blobs-to-private.mjs --dry-run
 *   node scripts/migrate-blobs-to-private.mjs --verify-only
 *
 * Required environment variables (never print these):
 *   OLD_BLOB_READ_WRITE_TOKEN  - read/write token for the existing public store
 *   NEW_BLOB_READ_WRITE_TOKEN  - read/write token for the new private store
 *   DATABASE_URL               - Neon connection string (read-only access for the script)
 *
 * Flags:
 *   --dry-run      Log what would be migrated. No Blob writes, no DB updates.
 *   --verify-only  Check that every row's destination object exists in the new
 *                  private store. No writes, no DB updates. Exits non-zero if
 *                  any row is missing or unverified.
 */

import { get, head, put } from "@vercel/blob";
import { Pool } from "@neondatabase/serverless";

const OLD_TOKEN = process.env.OLD_BLOB_READ_WRITE_TOKEN;
const NEW_TOKEN = process.env.NEW_BLOB_READ_WRITE_TOKEN;

const DRY_RUN = process.argv.includes("--dry-run");
const VERIFY_ONLY = process.argv.includes("--verify-only");

if (DRY_RUN && VERIFY_ONLY) {
  console.error("ERROR: --dry-run and --verify-only are mutually exclusive.");
  process.exit(1);
}

let successCount = 0;
let skippedCount = 0;
let failedCount = 0;

function redacted() {
  return "[redacted]";
}

async function readStreamToBytes(stream) {
  const chunks = [];
  const reader = stream.getReader();
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value) chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const total = chunks.reduce((sum, c) => sum + c.byteLength, 0);
  const result = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    result.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return result;
}

function parseStoreIdFromToken(token) {
  const parts = token.split("_");
  // vercel_blob_rw_<storeId>_<suffix> -> parts[3] is storeId
  return parts.length >= 4 ? parts[3] : null;
}

function constructPrivateUrl(pathname, storeId) {
  return `https://${storeId}.private.blob.vercel-storage.com/${pathname}`;
}

async function processRow(pool, row) {
  const { id, pathname, mime_type, size_bytes, blob_url } = row;

  if (!pathname) {
    console.error(`ROW ${id}: missing pathname, skipping.`);
    failedCount++;
    return;
  }

  const shortId = String(id).slice(0, 8);
  const label = `ROW ${shortId} (${pathname})`;

  // Idempotency: check if destination already exists before doing any work.
  // Never treat a put() error as proof of existence; always verify with head().
  if (!DRY_RUN && !VERIFY_ONLY) {
    try {
      await head(pathname, { token: NEW_TOKEN });
      console.log(`${label}: already exists in destination store, skipping.`);
      skippedCount++;
      return;
    } catch {
      // Destination does not exist yet; proceed with migration.
    }
  }

  if (DRY_RUN) {
    const hasOldUrl = Boolean(blob_url);
    console.log(`[dry-run] ${label}: would migrate from old store (hasUrl=${hasOldUrl}).`);
    return;
  }

  if (VERIFY_ONLY) {
    try {
      const meta = await head(pathname, { token: NEW_TOKEN });
      const sizeOk = meta.size === Number(size_bytes || 0);
      const contentTypeOk =
        meta.contentType === (mime_type || "application/octet-stream");
      const ok = sizeOk && contentTypeOk;
      if (ok) {
        console.log(`${label}: destination verified OK.`);
      } else {
        console.error(
          `${label}: destination mismatch (size: ${meta.size} vs ${size_bytes}; contentType: ${meta.contentType} vs ${mime_type}).`,
        );
        failedCount++;
      }
      return;
    } catch {
      console.error(`${label}: destination NOT found in new store.`);
      failedCount++;
      return;
    }
  }

  // 1. Read the object from the old public store using the old token.
  let body;
  try {
    const result = await get(pathname, { access: "public", token: OLD_TOKEN });
    if (!result || result.statusCode !== 200 || !result.stream) {
      throw new Error("No readable stream returned from old store.");
    }
    body = await readStreamToBytes(result.stream);
  } catch (error) {
    console.error(`${label}: failed to read from old store: ${error instanceof Error ? error.message : "unknown error"}`);
    failedCount++;
    return;
  }

  // 2. Write to the new private store with access: "private" and the new token.
  // addRandomSuffix: false preserves the original pathname.
  // allowOverwrite: false prevents accidental overwrites.
  try {
    await put(pathname, body, {
      access: "private",
      token: NEW_TOKEN,
      contentType: mime_type || undefined,
      addRandomSuffix: false,
      allowOverwrite: false,
    });
  } catch (error) {
    console.error(`${label}: failed to write to new private store: ${error instanceof Error ? error.message : "unknown error"}`);
    failedCount++;
    return;
  }

  // 3. Verify the destination object exists and metadata matches before updating DB.
  let verified = false;
  try {
    const meta = await head(pathname, { token: NEW_TOKEN });
    verified =
      meta.size === body.byteLength &&
      meta.contentType === (mime_type || "application/octet-stream");
  } catch {
    verified = false;
  }

  if (!verified) {
    console.error(`${label}: destination verification failed after write.`);
    failedCount++;
    return;
  }

  // 4. Update blob_url to the new private store URL.
  const newStoreId = parseStoreIdFromToken(NEW_TOKEN);
  const newBlobUrl = newStoreId
    ? constructPrivateUrl(pathname, newStoreId)
    : null;

  if (!newBlobUrl) {
    console.error(`${label}: could not determine new store ID from token.`);
    failedCount++;
    return;
  }

  try {
    await pool.query(
      `UPDATE campaign_files SET blob_url = $1 WHERE id = $2`,
      [newBlobUrl, id],
    );
    console.log(`${label}: migrated and blob_url updated.`);
    successCount++;
  } catch (error) {
    console.error(`${label}: database update failed: ${error instanceof Error ? error.message : "unknown error"}`);
    failedCount++;
  }
}

async function main() {
  if (!OLD_TOKEN || !NEW_TOKEN) {
    console.error("ERROR: OLD_BLOB_READ_WRITE_TOKEN and NEW_BLOB_READ_WRITE_TOKEN are required.");
    console.error("Set them in your environment before running this script.");
    process.exit(1);
  }

  const databaseUrl = process.env.DATABASE_URL;
  if (!databaseUrl) {
    console.error("ERROR: DATABASE_URL is required.");
    process.exit(1);
  }

  console.log(`Mode: ${VERIFY_ONLY ? "verify-only" : DRY_RUN ? "dry-run" : "migrate"}`);
  console.log(`Old token: ${redacted("OLD_BLOB_READ_WRITE_TOKEN")}`);
  console.log(`New token: ${redacted("NEW_BLOB_READ_WRITE_TOKEN")}`);

  const pool = new Pool({ connectionString: databaseUrl });

  try {
    // Read all campaign_files rows. We use raw SQL here because this is a
    // standalone script; the @/ path aliases used by src/ modules do not
    // resolve outside the Next.js application.
    const result = await pool.query(
      `SELECT id, campaign_id, kind, blob_url, pathname, mime_type, size_bytes
       FROM campaign_files
       ORDER BY campaign_id, kind`
    );

    const rows = result.rows;
    console.log(`Found ${rows.length} campaign file row(s).`);

    for (const row of rows) {
      await processRow(pool, row);
    }

    console.log(
      `\nSummary: ${successCount} succeeded, ${skippedCount} skipped, ${failedCount} failed.`,
    );

    if (failedCount > 0) {
      process.exit(1);
    }
  } finally {
    await pool.end().catch(() => undefined);
  }
}

main().catch((error) => {
  console.error("FATAL:", error instanceof Error ? error.message : String(error));
  process.exit(1);
});
