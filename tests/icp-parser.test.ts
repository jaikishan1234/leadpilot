import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { parseIcpText } from "../src/lib/icp/parser.ts";
import {
  findIcpUsabilityIssues,
  icpDataSchema,
  isIcpUsable,
  type IcpData,
} from "../src/lib/icp/schema.ts";

const USABLE_ICP: IcpData = icpDataSchema.parse({
  companyDescription: "AI-driven sales development platform.",
  segment: "Market Research & Consulting Firms",
  bestFitSegments: ["Market Research & Consulting Firms"],
  industry: "Professional Services",
  headcountRanges: ["51-100"],
  targetLocations: ["North America"],
  primaryBuyerTitles: ["Chief Marketing Officer"],
});

function icp(overrides: Partial<IcpData>): IcpData {
  return icpDataSchema.parse({ ...USABLE_ICP, ...overrides });
}

describe("Reference ICP parser", () => {
  it("parses the expected fields without warnings", () => {
    const { data, warnings } = parseIcpText(
      `Roister · ICP v5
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
`,
    );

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
    const { data } = parseIcpText(
      `Roister · ICP v5
ORGANIZATION
Roister
ICP VERSION
v5
COMPANY
roister Core™
DOMAIN
roister.ai
COMPANY DESCRIPTION
AI-driven Sales Development platform.
LEAD MAGNET
Receive a free AI sales strategy audit.
BEST-FIT SEGMENTS
Market Research & Consulting Firms, SaaS Companies, E-commerce & Shipping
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
SOLUTIONS
Automates lead gen.
VALUE PROP
To cut SDR costs.
HEADCOUNT
51-100
TARGET LOCATION
North America
PRIMARY BUYER TITLES
Chief Marketing Officer
POSITIVE FIT SIGNALS
Goal to cut costs
NEGATIVE FIT SIGNALS
Growing in-house SDRs
DISQUALIFYING SIGNALS
No budget for tech investments
`,
    );
    assert.ok(data.bestFitSegments.includes("E-commerce & Shipping"));
    assert.ok(!data.bestFitSegments.includes("E-commerce &"));
  });

  it("does not treat COMPANY as COMPANY DESCRIPTION", () => {
    const { data } = parseIcpText(
      `ORGANIZATION
Acme
COMPANY
Acme Corp
COMPANY DESCRIPTION
AI-driven Sales Development platform.
INDUSTRY
Professional Services
SEGMENT
Consulting Firms
HEADCOUNT
51-100
TARGET LOCATION
North America
PRIMARY BUYER TITLES
Chief Marketing Officer
`,
    );
    assert.equal(data.company, "Acme Corp");
    assert.match(data.companyDescription ?? "", /Sales Development platform/);
  });

  it("returns warnings when required fields are missing", () => {
    const { warnings } = parseIcpText("ORGANIZATION\nAcme\n");
    assert.ok(warnings.length > 0);
  });
});

describe("ICP usability", () => {
  it("reports no issues for a usable ICP", () => {
    const issues = findIcpUsabilityIssues(USABLE_ICP);
    assert.deepEqual(issues, []);
    assert.ok(isIcpUsable(USABLE_ICP));
  });

  it("reports issues for an ICP missing company description", () => {
    const issues = findIcpUsabilityIssues(icp({ companyDescription: "" }));
    assert.ok(issues.length > 0);
    assert.ok(issues.some((i) => i.field === "companyDescription"));
    assert.ok(!isIcpUsable(icp({ companyDescription: "" })));
  });

  it("reports issues for an ICP missing segment and best-fit segments", () => {
    const issues = findIcpUsabilityIssues(
      icp({ segment: "", bestFitSegments: [] }),
    );
    assert.ok(issues.some((i) => i.field === "segment"));
    assert.ok(!isIcpUsable(icp({ segment: "", bestFitSegments: [] })));
  });

  it("reports issues for an ICP missing industry", () => {
    const issues = findIcpUsabilityIssues(icp({ industry: "" }));
    assert.ok(issues.some((i) => i.field === "industry"));
    assert.ok(!isIcpUsable(icp({ industry: "" })));
  });

  it("reports issues for an ICP missing headcount ranges", () => {
    const issues = findIcpUsabilityIssues(icp({ headcountRanges: [] }));
    assert.ok(issues.some((i) => i.field === "headcountRanges"));
    assert.ok(!isIcpUsable(icp({ headcountRanges: [] })));
  });

  it("reports issues for an ICP missing target locations", () => {
    const issues = findIcpUsabilityIssues(icp({ targetLocations: [] }));
    assert.ok(issues.some((i) => i.field === "targetLocations"));
    assert.ok(!isIcpUsable(icp({ targetLocations: [] })));
  });

  it("reports issues for an ICP missing primary buyer titles", () => {
    const issues = findIcpUsabilityIssues(icp({ primaryBuyerTitles: [] }));
    assert.ok(issues.some((i) => i.field === "primaryBuyerTitles"));
    assert.ok(!isIcpUsable(icp({ primaryBuyerTitles: [] })));
  });

  it("reports all issues for an empty ICP", () => {
    const emptyIcp = icpDataSchema.parse({});
    const issues = findIcpUsabilityIssues(emptyIcp);
    assert.equal(issues.length, 6);
    assert.ok(
      issues.every(
        (i) =>
          i.field === "companyDescription" ||
          i.field === "segment" ||
          i.field === "industry" ||
          i.field === "headcountRanges" ||
          i.field === "targetLocations" ||
          i.field === "primaryBuyerTitles",
      ),
    );
    assert.ok(!isIcpUsable(emptyIcp));
  });

  it("uses best-fit segments as a fallback for segment", () => {
    const issues = findIcpUsabilityIssues(
      icp({ segment: "", bestFitSegments: ["Segment A"] }),
    );
    assert.ok(!issues.some((i) => i.field === "segment"));
    assert.ok(
      isIcpUsable(icp({ segment: "", bestFitSegments: ["Segment A"] })),
    );
  });
});
