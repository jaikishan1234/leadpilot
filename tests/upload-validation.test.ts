import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { inspectFilePrefix } from "../src/lib/content-sniff.ts";
import {
  buildStoragePathname,
  fileNameFromPathname,
  formatBytes,
  isPathnameForCampaign,
  sanitizeFileName,
  validateFileSelection,
} from "../src/lib/file-rules.ts";
import { contentDispositionAttachment } from "../src/lib/http.ts";

const CAMPAIGN_ID = "11111111-1111-4111-8111-111111111111";
const OTHER_CAMPAIGN_ID = "22222222-2222-4222-8222-222222222222";

function bytesOf(text: string): Uint8Array {
  return new TextEncoder().encode(text);
}

describe("file selection rules", () => {
  it("accepts a valid CSV and PDF", () => {
    assert.deepEqual(
      validateFileSelection(
        { name: "leads.csv", size: 1_000, type: "text/csv" },
        "csv",
        10_000,
      ),
      { ok: true },
    );

    assert.deepEqual(
      validateFileSelection(
        { name: "icp.pdf", size: 1_000, type: "application/pdf" },
        "icp",
        10_000,
      ),
      { ok: true },
    );
  });

  it("accepts an empty browser MIME type when the extension is right", () => {
    const result = validateFileSelection(
      { name: "leads.csv", size: 1_000, type: "" },
      "csv",
      10_000,
    );
    assert.equal(result.ok, true);
  });

  it("rejects the wrong extension", () => {
    const result = validateFileSelection(
      { name: "leads.pdf", size: 1_000, type: "text/csv" },
      "csv",
      10_000,
    );
    assert.equal(result.ok, false);
    assert.match(result.error ?? "", /Choose a CSV file/);
  });

  it("rejects an unsupported MIME type", () => {
    const result = validateFileSelection(
      { name: "leads.csv", size: 1_000, type: "image/png" },
      "csv",
      10_000,
    );
    assert.equal(result.ok, false);
    assert.match(result.error ?? "", /not supported/);
  });

  it("rejects empty and oversized files", () => {
    const empty = validateFileSelection(
      { name: "leads.csv", size: 0, type: "text/csv" },
      "csv",
      10_000,
    );
    assert.equal(empty.ok, false);

    const oversized = validateFileSelection(
      { name: "leads.csv", size: 10_001, type: "text/csv" },
      "csv",
      10_000,
    );
    assert.equal(oversized.ok, false);
    assert.match(oversized.error ?? "", /too large/);
  });
});

describe("file names and pathnames", () => {
  it("strips path separators and control characters", () => {
    assert.equal(sanitizeFileName("../../evil.csv"), "evil.csv");
    assert.equal(sanitizeFileName("bad\u0000name.csv"), "badname.csv");
    assert.equal(sanitizeFileName('report<>:"|?*.pdf'), "report.pdf");
    assert.equal(sanitizeFileName("   .csv"), "file.csv");
  });

  it("preserves the extension and caps the stem", () => {
    const sanitized = sanitizeFileName(`${"a".repeat(200)}.pdf`);
    assert.equal(sanitized.endsWith(".pdf"), true);
    assert.equal(sanitized.length, 104);
  });

  it("builds a campaign-scoped pathname and reads the display name", () => {
    const pathname = buildStoragePathname(CAMPAIGN_ID, "csv", "My Leads.csv");

    assert.equal(pathname.startsWith(`campaigns/${CAMPAIGN_ID}/csv/`), true);
    assert.equal(pathname.endsWith("-My Leads.csv"), true);
    assert.equal(fileNameFromPathname(pathname), "My Leads.csv");
    assert.equal(isPathnameForCampaign(pathname, CAMPAIGN_ID, "csv"), true);
  });

  it("rejects cross-campaign, wrong-kind, and traversal pathnames", () => {
    const pathname = buildStoragePathname(CAMPAIGN_ID, "csv", "leads.csv");

    assert.equal(
      isPathnameForCampaign(pathname, OTHER_CAMPAIGN_ID, "csv"),
      false,
    );
    assert.equal(isPathnameForCampaign(pathname, CAMPAIGN_ID, "icp"), false);
    assert.equal(
      isPathnameForCampaign(
        `campaigns/${CAMPAIGN_ID}/csv/../icp/leads.csv`,
        CAMPAIGN_ID,
        "csv",
      ),
      false,
    );
    assert.equal(
      isPathnameForCampaign(
        `campaigns/${CAMPAIGN_ID}/csv/nested/leads.csv`,
        CAMPAIGN_ID,
        "csv",
      ),
      false,
    );
    assert.equal(
      isPathnameForCampaign(
        `campaigns/${CAMPAIGN_ID}/csv/leads.csv`,
        CAMPAIGN_ID,
        "csv",
      ),
      false,
    );
    assert.equal(
      isPathnameForCampaign(
        `campaigns\\${CAMPAIGN_ID}\\csv\\leads.csv`,
        CAMPAIGN_ID,
        "csv",
      ),
      false,
    );
  });
});

describe("bounded content inspection", () => {
  it("accepts a normal CSV, including a UTF-8 BOM", () => {
    assert.equal(
      inspectFilePrefix("csv", bytesOf("Email,Full Name\na@b.com,Alice\n")).ok,
      true,
    );

    const bom = new Uint8Array([
      0xef,
      0xbb,
      0xbf,
      ...bytesOf("Email,Full Name\na@b.com,Alice\n"),
    ]);
    assert.equal(inspectFilePrefix("csv", bom).ok, true);
  });

  it("accepts a CSV prefix that ends mid multi-byte character", () => {
    const full = bytesOf("Email,Full Name\na@b.com,Café");
    const truncated = full.subarray(0, full.length - 1);
    assert.equal(inspectFilePrefix("csv", truncated).ok, true);
  });

  it("rejects empty, whitespace-only, and invalid UTF-8 CSVs", () => {
    assert.equal(inspectFilePrefix("csv", new Uint8Array()).ok, false);
    assert.equal(inspectFilePrefix("csv", bytesOf("  \n \n")).ok, false);
    assert.equal(
      inspectFilePrefix("csv", new Uint8Array([0xff, 0xfe, 0x00])).ok,
      false,
    );
  });

  it("rejects NUL bytes, binary signatures, and control-heavy CSVs", () => {
    assert.equal(
      inspectFilePrefix("csv", bytesOf("Email\n\u0000bad")).ok,
      false,
    );

    assert.equal(
      inspectFilePrefix(
        "csv",
        new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
      ).ok,
      false,
    );

    assert.equal(
      inspectFilePrefix("csv", bytesOf("%PDF-1.7\n1 0 obj\n")).ok,
      false,
    );

    assert.equal(
      inspectFilePrefix("csv", bytesOf(`Email\n${"\u0001".repeat(100)}`)).ok,
      false,
    );
  });

  it("requires the PDF signature", () => {
    assert.equal(inspectFilePrefix("icp", bytesOf("%PDF-1.7\n1 0 obj\n")).ok, true);
    assert.equal(inspectFilePrefix("icp", bytesOf("not a pdf")).ok, false);
    assert.equal(inspectFilePrefix("icp", new Uint8Array()).ok, false);
  });
});

describe("formatting and headers", () => {
  it("formats byte sizes", () => {
    assert.equal(formatBytes(0), "0 B");
    assert.equal(formatBytes(1024), "1 KB");
    assert.equal(formatBytes(100 * 1024 * 1024), "100 MB");
  });

  it("builds an attachment header without raw line breaks", () => {
    const header = contentDispositionAttachment('résumé"\r\n.csv');

    assert.match(header, /^attachment; filename="/);
    assert.match(header, /filename\*=UTF-8''/);
    assert.equal(header.includes("\r"), false);
    assert.equal(header.includes("\n"), false);
  });
});
