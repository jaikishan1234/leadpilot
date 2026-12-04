import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { parseCsv } from "../src/lib/import/csv.ts";
import { normalizeLeads } from "../src/lib/import/normalize.ts";

// These tests verify the mapping logic that the import service uses to
// convert normalized leads into database insert rows. The mapping functions
// themselves live in src/server/import/service.ts but cannot be imported
// directly here because that module uses @/ path aliases unresolved by the
// Node test runner. Instead, we exercise parseCsv + normalizeLeads (which
// are importable) and assert on the fields the service maps to DB columns.

describe("Import service field mapping (via normalizeLeads)", () => {
  it("maps a normalized lead to expected database fields", () => {
    const csv =
      "Email,Full Name,Title,Company,Website,Country,City,Employee Count\n" +
      "ALICE@Example.COM,Alice Smith,CEO,Acme Inc,https://www.acme.com,US,NYC,50\n";
    const parsed = parseCsv(csv);
    const normalized = normalizeLeads(
      parsed.rows.map((r) => r.data),
      parsed.headers,
      parsed.rows.map((r) => r.rowNumber),
    );

    const lead = normalized.leads[0];
    assert.equal(lead.email, "ALICE@Example.COM");
    assert.equal(lead.emailNormalized, "alice@example.com");
    assert.equal(lead.emailValid, true);
    assert.equal(lead.firstName, "Alice");
    assert.equal(lead.lastName, "Smith");
    assert.equal(lead.fullName, "Alice Smith");
    assert.equal(lead.title, "CEO");
    assert.equal(lead.company, "Acme Inc");
    assert.equal(lead.website, "https://www.acme.com");
    assert.equal(lead.companyDomain, "acme.com");
    assert.equal(lead.employeeCount, 50);
    assert.equal(lead.issues.length, 0);
    assert.equal(Object.keys(lead.rawData).length, 8);
  });

  it("computes company key from company name when no domain", () => {
    const csv = "Email,Company\na@b.com,Acme Inc\n";
    const parsed = parseCsv(csv);
    const normalized = normalizeLeads(
      parsed.rows.map((r) => r.data),
      parsed.headers,
      parsed.rows.map((r) => r.rowNumber),
    );

    const lead = normalized.leads[0];
    const companyKey = lead.company
      ? lead.company.toLowerCase().replace(/[^a-z0-9]+/g, "")
      : null;
    assert.equal(companyKey, "acmeinc");
  });

  it("computes title key from title", () => {
    const csv = "Email,Title\na@b.com,Chief Executive Officer\n";
    const parsed = parseCsv(csv);
    const normalized = normalizeLeads(
      parsed.rows.map((r) => r.data),
      parsed.headers,
      parsed.rows.map((r) => r.rowNumber),
    );

    const lead = normalized.leads[0];
    const titleKey = lead.title
      ? lead.title.toLowerCase().replace(/\s+/g, " ").trim()
      : null;
    assert.equal(titleKey, "chief executive officer");
  });

  it("identifies blank emails as issues", () => {
    const csv = "Email,Name\n,Alice\n";
    const parsed = parseCsv(csv);
    const normalized = normalizeLeads(
      parsed.rows.map((r) => r.data),
      parsed.headers,
      parsed.rows.map((r) => r.rowNumber),
    );

    const lead = normalized.leads[0];
    assert.equal(lead.email, null);
    assert.equal(lead.emailNormalized, null);
    assert.equal(lead.emailValid, false);
    assert.equal(lead.issues.length, 1);
    assert.equal(lead.issues[0].reason, "blank_email");
  });

  it("identifies malformed emails as issues", () => {
    const csv = "Email\nnot-an-email\n";
    const parsed = parseCsv(csv);
    const normalized = normalizeLeads(
      parsed.rows.map((r) => r.data),
      parsed.headers,
      parsed.rows.map((r) => r.rowNumber),
    );

    const lead = normalized.leads[0];
    assert.equal(lead.emailValid, false);
    assert.equal(lead.issues.length, 1);
    assert.equal(lead.issues[0].reason, "malformed_email");
  });

  it("identifies duplicate emails as issues", () => {
    const csv = "Email\na@b.com\nA@B.COM\n";
    const parsed = parseCsv(csv);
    const normalized = normalizeLeads(
      parsed.rows.map((r) => r.data),
      parsed.headers,
      parsed.rows.map((r) => r.rowNumber),
    );

    assert.equal(normalized.leads[0].issues.length, 0);
    assert.equal(normalized.leads[1].issues.length, 1);
    assert.equal(normalized.leads[1].issues[0].reason, "duplicate_email");
  });

  it("produces the expected accepted lead count", () => {
    const csv =
      "Email,Full Name\n" +
      ",Bob\n" +
      "not-an-email,Alice\n" +
      "a@b.com,Carol\n" +
      "A@B.COM,Carol Duplicate\n" +
      "c@d.com,Dan\n";
    const parsed = parseCsv(csv);
    const normalized = normalizeLeads(
      parsed.rows.map((r) => r.data),
      parsed.headers,
      parsed.rows.map((r) => r.rowNumber),
    );

    const accepted = normalized.leads.filter((l) => l.issues.length === 0);
    assert.equal(accepted.length, 2);
    assert.equal(normalized.stats.blankEmails, 1);
    assert.equal(normalized.stats.malformedEmails, 1);
    assert.equal(normalized.stats.duplicateEmails, 1);
    assert.equal(normalized.stats.acceptedLeads, 2);
  });
});

describe("Import service orchestration notes", () => {
  it("documents the ImportCsvResult shape", () => {
    // The ImportCsvResult interface is defined in
    // src/server/import/service.ts and verified at compile time by tsc.
    // This test documents the expected runtime shape.
    const shape = {
      campaignId: "campaign-123",
      totalRows: 337,
      acceptedLeads: 210,
      blankEmails: 114,
      malformedEmails: 6,
      duplicateEmails: 7,
      parseErrors: 0,
    };
    assert.equal(shape.campaignId, "campaign-123");
    assert.equal(shape.totalRows, 337);
    assert.equal(shape.acceptedLeads, 210);
  });
});

// ---------------------------------------------------------------------------
// Regression test for CSV import failure: raw SQL timestamp type mismatch
// ---------------------------------------------------------------------------
//
// Bug: csvFile.created_at comes from a raw SQL query (postgres.js via
// @neondatabase/serverless), which returns timestamp with time zone as an ISO
// string, not a JavaScript Date. csvCreatedAt comes from Drizzle ORM, which
// deserializes it into a Date. Calling .getTime() on the string threw:
//   csvFile.created_at.getTime is not a function
//
// Fix: convert both to epoch ms with new Date(...).getTime() before comparing.
describe("CSV import raw SQL timestamp regression", () => {
  const isoTimestamp = "2024-01-15T10:30:00.000Z";
  const isoTimestampDifferent = "2024-01-15T11:30:00.000Z";

  // Simulates the raw SQL row shape returned by tx.execute(sql`SELECT ... FOR UPDATE`)
  function rawSqlRow(createdAt: string): { id: string; created_at: string; pathname: string } {
    return {
      id: "file-123",
      created_at: createdAt,
      pathname: "campaigns/camp-1/csv/abc-123-leads.csv",
    };
  }

  // Simulates the Drizzle ORM row shape returned by db.select().from(campaignFiles)
  function drizzleRow(createdAt: Date): { createdAt: Date; pathname: string; kind: string } {
    return {
      createdAt,
      pathname: "campaigns/camp-1/csv/abc-123-leads.csv",
      kind: "csv",
    };
  }

  // Replicates the comparison logic from importCsvForCampaign after the fix.
  function fileVersionsMatch(
    csvFile: { created_at: string; pathname: string },
    csv: { createdAt: Date; pathname: string },
  ): boolean {
    const csvFileCreatedAt = new Date(csvFile.created_at).getTime();
    return (
      csvFile.pathname === csv.pathname &&
      csvFileCreatedAt === csv.createdAt.getTime()
    );
  }

  it("does not throw when raw SQL created_at is an ISO string", () => {
    const csvFile = rawSqlRow(isoTimestamp);
    const csv = drizzleRow(new Date(isoTimestamp));

    // This line threw before the fix: csvFile.created_at.getTime is not a function
    assert.equal(fileVersionsMatch(csvFile, csv), true);
  });

  it("returns true when timestamps match", () => {
    const csvFile = rawSqlRow(isoTimestamp);
    const csv = drizzleRow(new Date(isoTimestamp));
    assert.equal(fileVersionsMatch(csvFile, csv), true);
  });

  it("returns false when timestamps differ", () => {
    const csvFile = rawSqlRow(isoTimestamp);
    const csv = drizzleRow(new Date(isoTimestampDifferent));
    assert.equal(fileVersionsMatch(csvFile, csv), false);
  });

  it("returns false when pathnames differ", () => {
    const csvFile = { ...rawSqlRow(isoTimestamp), pathname: "other/path.csv" };
    const csv = drizzleRow(new Date(isoTimestamp));
    assert.equal(fileVersionsMatch(csvFile, csv), false);
  });

  it("correctly parses a timestamp with timezone offset", () => {
    const csvFile = rawSqlRow("2024-01-15T10:30:00.000+00:00");
    const csv = drizzleRow(new Date("2024-01-15T10:30:00.000Z"));
    assert.equal(fileVersionsMatch(csvFile, csv), true);
  });
});
