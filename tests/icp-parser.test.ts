import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { parseIcpText } from "../src/lib/icp/parser.ts";

const REFERENCE_STYLE_TEXT = `Roister · ICP v5
ORGANIZATION
Roister
ICP VERSION
v5
COMPANY
roister Core™
DOMAIN
roister.ai
COMPANY DESCRIPTION
AI-driven Sales Development platform for B2B companies, automating outbound tasks.
LEAD MAGNET
Receive a free AI sales strategy audit.
BEST-FIT SEGMENTS
Market Research & Consulting Firms, SaaS Companies, Cloud Infrastructure & DevOps, E-commerce &
Shipping, Franchise-Focused Accounting
DESCRIPTION
Firms offering market insights and consulting services.
INDUSTRY
Professional Services
NICHE
Consulting
SUB-NICHE
Market Research & Consulting
PAINS
High SDR costs reducing profitability.
Low-quality leads affecting advisory efficiency.
SOLUTIONS
Automates lead gen, 24/7 AI management.
VALUE PROP
To cut SDR costs and improve lead quality.
HEADCOUNT
51-100, 101-200
TARGET LOCATION
North America, Europe
PRIMARY BUYER TITLES
Chief Marketing Officer, Director of Sales
SECONDARY BUYER TITLES
VP of Strategy, Sales Manager
POSITIVE FIT SIGNALS
Goal to cut costs
Expanding sales efforts
NEGATIVE FIT SIGNALS
Growing in-house SDRs
DISQUALIFYING SIGNALS
No budget for tech investments
Firmographics
ICP Summary
Segment: Market Research & Consulting Firms
`;

describe("Reference ICP parser", () => {
  it("parses the expected fields without warnings", () => {
    const { data, warnings } = parseIcpText(REFERENCE_STYLE_TEXT);

    assert.equal(data.organization, "Roister");
    assert.equal(data.icpVersion, "v5");
    assert.equal(data.domain, "roister.ai");
    assert.equal(data.industry, "Professional Services");
    assert.equal(data.niche, "Consulting");
    assert.equal(data.subNiche, "Market Research & Consulting");
    assert.equal(data.segment, "Market Research & Consulting Firms");
    assert.deepEqual(data.headcountRanges, ["51-100", "101-200"]);
    assert.deepEqual(data.targetLocations, ["North America", "Europe"]);
    assert.deepEqual(data.primaryBuyerTitles, [
      "Chief Marketing Officer",
      "Director of Sales",
    ]);
    assert.deepEqual(data.secondaryBuyerTitles, [
      "VP of Strategy",
      "Sales Manager",
    ]);
    assert.deepEqual(data.positiveSignals, [
      "Goal to cut costs",
      "Expanding sales efforts",
    ]);
    assert.deepEqual(data.negativeSignals, ["Growing in-house SDRs"]);
    assert.deepEqual(data.disqualifyingSignals, [
      "No budget for tech investments",
    ]);
    assert.deepEqual(warnings, []);
  });

  it("does not split a wrapped comma-separated value", () => {
    const { data } = parseIcpText(REFERENCE_STYLE_TEXT);
    assert.ok(data.bestFitSegments.includes("E-commerce & Shipping"));
    assert.ok(!data.bestFitSegments.includes("E-commerce &"));
  });

  it("does not treat COMPANY as COMPANY DESCRIPTION", () => {
    const { data } = parseIcpText(REFERENCE_STYLE_TEXT);
    assert.equal(data.company, "roister Core™");
    assert.match(
      data.companyDescription ?? "",
      /Sales Development platform/,
    );
  });

  it("returns warnings when required fields are missing", () => {
    const { warnings } = parseIcpText("ORGANIZATION\nAcme\n");
    assert.ok(warnings.length > 0);
  });
});
