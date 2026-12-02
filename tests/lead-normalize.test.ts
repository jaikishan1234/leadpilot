import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { readFileSync } from "node:fs";

import { normalizeLeads } from "../src/lib/import/normalize.ts";
import { parseCsv } from "../src/lib/import/csv.ts";

function normalizeCsv(csv: string) {
  const parsed = parseCsv(csv);
  return normalizeLeads(
    parsed.rows.map((r) => r.data),
    parsed.headers,
    parsed.rows.map((r) => r.rowNumber),
  );
}

describe("Lead normalization", () => {
  it("maps common header aliases to canonical fields", () => {
    const { leads } = normalizeCsv(
      "E-Mail,First_Name,Last Name,Job Title,Organization,Company Website,Company Industry,Country,City,Company Size,LinkedIn URL\n" +
        "ALICE@Example.COM,Alice,Smith,CEO,Acme Inc,https://www.acme.com,Tech,US,NYC,50,https://linkedin.com/in/alice\n",
    );

    assert.equal(leads.length, 1);
    const lead = leads[0];
    assert.equal(lead.email, "ALICE@Example.COM");
    assert.equal(lead.emailNormalized, "alice@example.com");
    assert.equal(lead.emailValid, true);
    assert.equal(lead.firstName, "Alice");
    assert.equal(lead.lastName, "Smith");
    assert.equal(lead.title, "CEO");
    assert.equal(lead.company, "Acme Inc");
    assert.equal(lead.website, "https://www.acme.com");
    assert.equal(lead.companyDomain, "acme.com");
    assert.equal(lead.industry, "Tech");
    assert.equal(lead.country, "US");
    assert.equal(lead.city, "NYC");
    assert.equal(lead.employeeCount, 50);
    assert.equal(lead.linkedinUrl, "https://linkedin.com/in/alice");
  });

  it("header matching is case-insensitive and tolerates spaces/underscores", () => {
    const { leads } = normalizeCsv(
      "eMAIL,FIRST NAME,last_name,Full Name\n" +
        "a@b.com,Jane,Doe,Jane Doe\n",
    );

    assert.equal(leads[0].emailNormalized, "a@b.com");
    assert.equal(leads[0].firstName, "Jane");
    assert.equal(leads[0].lastName, "Doe");
    assert.equal(leads[0].fullName, "Jane Doe");
  });

  it("normalizes email by trimming and lowercasing", () => {
    const { leads } = normalizeCsv("Email\n  ALICE@Example.COM  \n");

    assert.equal(leads[0].email, "ALICE@Example.COM");
    assert.equal(leads[0].emailNormalized, "alice@example.com");
    assert.equal(leads[0].emailValid, true);
  });

  it("flags blank emails", () => {
    const { leads, stats } = normalizeCsv("Email,Name\n,Alice\n");

    assert.equal(leads[0].email, null);
    assert.equal(leads[0].emailNormalized, null);
    assert.equal(leads[0].emailValid, false);
    assert.equal(leads[0].issues.length, 1);
    assert.equal(leads[0].issues[0].reason, "blank_email");
    assert.equal(stats.blankEmails, 1);
    assert.equal(stats.acceptedLeads, 0);
  });

  it("flags malformed emails", () => {
    const { leads, stats } = normalizeCsv("Email\nnot-an-email\na@b\n");

    assert.equal(leads[0].issues[0].reason, "malformed_email");
    assert.equal(leads[0].issues[0].email, "not-an-email");
    assert.equal(leads[1].issues[0].reason, "malformed_email");
    assert.equal(leads[1].issues[0].email, "a@b");
    assert.equal(stats.malformedEmails, 2);
    assert.equal(stats.acceptedLeads, 0);
  });

  it("accepts valid emails and rejects duplicates", () => {
    const { leads, stats } = normalizeCsv(
      "Email\na@b.com\nA@B.COM\nc@d.com\n",
    );

    assert.equal(leads[0].issues.length, 0);
    assert.equal(leads[1].issues.length, 1);
    assert.equal(leads[1].issues[0].reason, "duplicate_email");
    assert.equal(leads[1].issues[0].email, "A@B.COM");
    assert.equal(leads[2].issues.length, 0);
    assert.equal(stats.duplicateEmails, 1);
    assert.equal(stats.acceptedLeads, 2);
  });

  it("splits a full name when first and last names are missing", () => {
    const { leads } = normalizeCsv("Email,Full Name\na@b.com,Mary Ann Smith\n");

    assert.equal(leads[0].fullName, "Mary Ann Smith");
    assert.equal(leads[0].firstName, "Mary");
    assert.equal(leads[0].lastName, "Ann Smith");
  });

  it("keeps first name only when full name is a single token", () => {
    const { leads } = normalizeCsv("Email,Full Name\na@b.com,Jane\n");

    assert.equal(leads[0].firstName, "Jane");
    assert.equal(leads[0].lastName, null);
  });

  it("does not split when first and last names are already present", () => {
    const { leads } = normalizeCsv(
      "Email,First Name,Last Name,Full Name\na@b.com,John,Doe,John Q. Doe\n",
    );

    assert.equal(leads[0].firstName, "John");
    assert.equal(leads[0].lastName, "Doe");
    assert.equal(leads[0].fullName, "John Q. Doe");
  });

  it("normalizes company names by collapsing whitespace", () => {
    const { leads } = normalizeCsv("Email,Company\na@b.com,  Acme   Inc  \n");

    assert.equal(leads[0].company, "Acme Inc");
  });

  it("normalizes website to a domain by stripping scheme, www, path, and port", () => {
    const cases: Array<[string, string | null]> = [
      ["https://www.acme.com/path", "acme.com"],
      ["http://xyz.co.uk", "xyz.co.uk"],
      ["www.example.com", "example.com"],
      ["https://sub.domain.com:8080/x?q=1", "sub.domain.com"],
      ["not-a-website", null],
      ["", null],
    ];

    for (const [input, expected] of cases) {
      const { leads } = normalizeCsv(`Email,Website\na@b.com,${input}\n`);
      assert.equal(leads[0].companyDomain, expected, `for input ${JSON.stringify(input)}`);
    }
  });

  it("parses employee count as exact number or range", () => {
    const { leads } = normalizeCsv(
      "Email,Employee Count\na@b.com,50\nb@b.com,10-20\nc@b.com,100+\n",
    );

    assert.equal(leads[0].employeeCount, 50);
    assert.equal(leads[0].employeeCountRange, null);
    assert.equal(leads[1].employeeCount, null);
    assert.equal(leads[1].employeeCountRange, "10-20");
    assert.equal(leads[2].employeeCount, null);
    assert.equal(leads[2].employeeCountRange, "100+");
  });

  it("does not reject leads when optional fields are missing", () => {
    const { leads, stats } = normalizeCsv("Email\na@b.com\n");

    assert.equal(stats.acceptedLeads, 1);
    assert.equal(leads[0].firstName, null);
    assert.equal(leads[0].company, null);
    assert.equal(leads[0].issues.length, 0);
  });

  it("preserves the raw CSV row in rawData", () => {
    const { leads } = normalizeCsv("Email,Full Name\na@b.com,Alice Smith\n");

    assert.deepEqual(leads[0].rawData, {
      Email: "a@b.com",
      "Full Name": "Alice Smith",
    });
  });

  it("assigns the correct row number to each issue", () => {
    // Header = row 1; ",Alice" = row 2 (blank email); "a@b.com,Bob" = row 3.
    const { leads } = normalizeCsv("Email,Name\n,Alice\na@b.com,Bob\n");

    assert.equal(leads[0].issues[0].rowNumber, 2);
    assert.equal(leads[0].issues[0].reason, "blank_email");
    assert.equal(leads[1].issues.length, 0);
  });

  it("produces deterministic stats matching the documented order of operations", () => {
    const csv =
      "Email,Full Name\n" +
      ",Bob\n" +
      "not-an-email,Alice\n" +
      "a@b.com,Carol\n" +
      "A@B.COM,Carol Duplicate\n" +
      "c@d.com,Dan\n";
    const { stats } = normalizeCsv(csv);

    assert.deepEqual(stats, {
      totalRows: 5,
      acceptedLeads: 2,
      blankEmails: 1,
      malformedEmails: 1,
      duplicateEmails: 1,
    });
  });

  it("matches the documented reference-CSV import counts", () => {
    const text = new TextDecoder("utf-8").decode(
      readFileSync("reference/roister_market_research_mixed.csv"),
    );
    const parsed = parseCsv(text);
    assert.equal(parsed.headers.length, 49);
    assert.equal(parsed.rows.length, 337);
    assert.equal(parsed.errors.length, 0);

    const result = normalizeLeads(
      parsed.rows.map((r) => r.data),
      parsed.headers,
      parsed.rows.map((r) => r.rowNumber),
    );

    assert.deepEqual(result.stats, {
      totalRows: 337,
      acceptedLeads: 210,
      blankEmails: 114,
      malformedEmails: 6,
      duplicateEmails: 7,
    });
  });
});
