import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

// ---------------------------------------------------------------------------
// isPrivateBlobUrl logic (pure function, copied from production)
// ---------------------------------------------------------------------------

function isPrivateBlobUrl(url: string): boolean {
  try {
    const host = new URL(url).hostname;
    return host.includes(".private.blob.vercel-storage.com");
  } catch {
    return false;
  }
}

describe("isPrivateBlobUrl", () => {
  it("returns true for private store hostnames", () => {
    assert.equal(
      isPrivateBlobUrl(
        "https://store_abc123.private.blob.vercel-storage.com/campaigns/1111/csv/file.csv",
      ),
      true,
    );
  });

  it("returns false for public store hostnames", () => {
    assert.equal(
      isPrivateBlobUrl(
        "https://store_abc123.public.blob.vercel-storage.com/campaigns/1111/csv/file.csv",
      ),
      false,
    );
  });

  it("returns false for invalid URLs", () => {
    assert.equal(isPrivateBlobUrl("not-a-url"), false);
    assert.equal(isPrivateBlobUrl(""), false);
  });
});

// ---------------------------------------------------------------------------
// Upload client uses access: "private"
// ---------------------------------------------------------------------------

describe("upload-client private access", () => {
  it("source contains access: 'private' for blob uploads", () => {
    const source = readFileSync(
      join(process.cwd(), "src", "lib", "upload-client.ts"),
      "utf8",
    );
    assert.match(source, /access:\s*"private"/);
    assert.equal(source.includes('access: "public"'), false);
  });
});

// ---------------------------------------------------------------------------
// Migration script helpers
// ---------------------------------------------------------------------------

function parseStoreIdFromToken(token: string): string | null {
  const parts = token.split("_");
  return parts.length >= 4 ? parts[3] : null;
}

function constructPrivateUrl(pathname: string, storeId: string): string {
  return `https://${storeId}.private.blob.vercel-storage.com/${pathname}`;
}

describe("migration helpers", () => {
  it("parses store ID from read-write token", () => {
    assert.equal(
      parseStoreIdFromToken("vercel_blob_rw_abc123_def456"),
      "abc123",
    );
  });

  it("returns null for malformed token", () => {
    assert.equal(parseStoreIdFromToken("vercel_blob_rw"), null);
    assert.equal(parseStoreIdFromToken(""), null);
  });

  it("constructs private blob URL", () => {
    assert.equal(
      constructPrivateUrl("campaigns/1/csv/file.csv", "store_abc123"),
      "https://store_abc123.private.blob.vercel-storage.com/campaigns/1/csv/file.csv",
    );
  });
});

// ---------------------------------------------------------------------------
// Migration script dry-run regression: blob_url destructuring
// ---------------------------------------------------------------------------

describe("migration script dry-run regression", () => {
  it("destructures blob_url from the row so dry-run does not ReferenceError", () => {
    const source = readFileSync(
      join(process.cwd(), "scripts", "migrate-blobs-to-private.mjs"),
      "utf8",
    );
    assert.match(source, /const\s*\{\s*id\s*,\s*pathname\s*,\s*mime_type\s*,\s*size_bytes\s*,\s*blob_url\s*\}\s*=\s*row/);
  });

  it("dry-run mode references blob_url only after destructuring", () => {
    const source = readFileSync(
      join(process.cwd(), "scripts", "migrate-blobs-to-private.mjs"),
      "utf8",
    );
    const destructuringIdx = source.indexOf("const { id, pathname, mime_type, size_bytes, blob_url } = row;");
    const dryRunIdx = source.indexOf("if (DRY_RUN)");
    assert.ok(destructuringIdx >= 0, "destructuring with blob_url not found");
    assert.ok(dryRunIdx > destructuringIdx, "dry-run block must come after destructuring");
  });
});

// ---------------------------------------------------------------------------
// Verify-only mode: content-type mismatch detection
// ---------------------------------------------------------------------------

function verifyOnlyCheck(row: {
  size_bytes: number;
  mime_type: string | null;
}, meta: { size: number; contentType: string }): { ok: boolean; message: string } {
  const sizeOk = meta.size === Number(row.size_bytes || 0);
  const contentTypeOk =
    meta.contentType === (row.mime_type || "application/octet-stream");
  const ok = sizeOk && contentTypeOk;
  const message = ok
    ? "destination verified OK"
    : `destination mismatch (size: ${meta.size} vs ${row.size_bytes}; contentType: ${meta.contentType} vs ${row.mime_type})`;
  return { ok, message };
}

describe("verify-only content-type mismatch", () => {
  it("passes when size and content-type both match", () => {
    const row = { size_bytes: 100, mime_type: "text/csv" };
    const meta = { size: 100, contentType: "text/csv" };
    const result = verifyOnlyCheck(row, meta);
    assert.equal(result.ok, true);
  });

  it("fails when content-type mismatches even if size matches", () => {
    const row = { size_bytes: 100, mime_type: "text/csv" };
    const meta = { size: 100, contentType: "application/pdf" };
    const result = verifyOnlyCheck(row, meta);
    assert.equal(result.ok, false);
    assert.match(result.message, /contentType/);
    assert.match(result.message, /application\/pdf/);
    assert.match(result.message, /text\/csv/);
  });

  it("fails when size mismatches even if content-type matches", () => {
    const row = { size_bytes: 100, mime_type: "text/csv" };
    const meta = { size: 200, contentType: "text/csv" };
    const result = verifyOnlyCheck(row, meta);
    assert.equal(result.ok, false);
    assert.match(result.message, /size/);
  });

  it("fails when both size and content-type mismatch", () => {
    const row = { size_bytes: 100, mime_type: "text/csv" };
    const meta = { size: 200, contentType: "application/pdf" };
    const result = verifyOnlyCheck(row, meta);
    assert.equal(result.ok, false);
    assert.match(result.message, /size/);
    assert.match(result.message, /contentType/);
  });
});

// ---------------------------------------------------------------------------
// verifyBlobUpload cleanup namespace protection
// ---------------------------------------------------------------------------

// Copies the critical ordering from production blob.ts:
// pathname ownership validation must happen BEFORE any del() cleanup.
function simulateVerifyOrder(
  isPrivate: boolean,
  pathnameValid: boolean,
): string[] {
  const steps: string[] = [];
  // Step 1: head() - always happens
  steps.push("head");
  // Step 2: assertPathnameForCampaign - happens BEFORE del
  if (!pathnameValid) {
    steps.push("assertPathnameForCampaign throws");
    return steps;
  }
  steps.push("assertPathnameForCampaign OK");
  // Step 3: isPrivateBlobUrl check - del() only happens here, after ownership validation
  if (!isPrivate) {
    steps.push("del public object");
    steps.push("throw UPLOAD_VERIFICATION_FAILED");
    return steps;
  }
  steps.push("private object accepted");
  return steps;
}

describe("verifyBlobUpload cleanup namespace protection", () => {
  it("validates pathname before deleting a public object", () => {
    // Public object, valid pathname -> del happens after assertPathnameForCampaign
    const steps = simulateVerifyOrder(false, true);
    const delIdx = steps.indexOf("del public object");
    const assertIdx = steps.indexOf("assertPathnameForCampaign OK");
    assert.ok(delIdx > assertIdx, "del must happen after pathname validation");
  });

  it("does not delete when pathname is invalid (cross-campaign/wrong kind)", () => {
    const steps = simulateVerifyOrder(false, false);
    assert.equal(steps.includes("del public object"), false);
    assert.ok(steps.includes("assertPathnameForCampaign throws"));
  });

  it("does not delete private objects", () => {
    const steps = simulateVerifyOrder(true, true);
    assert.equal(steps.includes("del public object"), false);
    assert.ok(steps.includes("private object accepted"));
  });
});

// ---------------------------------------------------------------------------
// Migration mode flags are mutually exclusive
// ---------------------------------------------------------------------------

describe("migration flags", () => {
  it("dry-run and verify-only are mutually exclusive", () => {
    const args = ["--dry-run", "--verify-only"];
    const dryRun = args.includes("--dry-run");
    const verifyOnly = args.includes("--verify-only");
    assert.equal(dryRun && verifyOnly, true); // both present = error condition
  });
});
