import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  buildGeneratedPrompts,
  computeIcpHash,
  computePromptHash,
  effectiveCompanyPrompt,
  stagePromptHash,
} from "../src/lib/icp/prompts.ts";
import { icpDataSchema } from "../src/lib/icp/schema.ts";
import { AI_SCHEMA_VERSION } from "../src/lib/ai/schema-version.ts";

const ICP = icpDataSchema.parse({
  organization: "Roister",
  segment: "Market Research & Consulting Firms",
  bestFitSegments: ["Market Research & Consulting Firms", "SaaS Companies"],
  industry: "Professional Services",
  niche: "Consulting",
  subNiche: "Market Research & Consulting",
  companyDescription: "AI-driven sales development platform.",
  headcountRanges: ["51-100", "101-200"],
  targetLocations: ["North America", "Europe"],
  primaryBuyerTitles: ["Chief Marketing Officer", "Director of Sales"],
  positiveSignals: ["Goal to cut costs"],
  negativeSignals: ["Growing in-house SDRs"],
  disqualifyingSignals: ["No budget for tech investments"],
});

describe("Prompt generation", () => {
  it("builds both prompts from the structured ICP", () => {
    const { companyPrompt, titlePrompt } = buildGeneratedPrompts(ICP);

    assert.match(companyPrompt, /Market Research & Consulting Firms/);
    assert.match(companyPrompt, /51-100/);
    assert.match(companyPrompt, /Professional Services/);
    assert.match(companyPrompt, /Goal to cut costs/);
    assert.doesNotMatch(companyPrompt, /IMPORTANT OUTPUT FORMAT/);

    assert.match(titlePrompt, /Chief Marketing Officer/);
    assert.match(titlePrompt, /Director of Sales/);
    assert.doesNotMatch(titlePrompt, /IMPORTANT OUTPUT FORMAT/);
  });

  it("appends the fixed JSON contract only at request time", () => {
    const { companyPrompt } = buildGeneratedPrompts(ICP);
    const effective = effectiveCompanyPrompt(companyPrompt);

    assert.ok(effective.startsWith(companyPrompt.trim()));
    assert.match(effective, /IMPORTANT OUTPUT FORMAT/);
    assert.match(effective, /"fit"\|"no_fit"/);
  });

  it("includes the exact model in the prompt hash", () => {
    const base = {
      companyPrompt: "company",
      titlePrompt: "title",
      icpHash: computeIcpHash(ICP),
    };

    const a = computePromptHash({ ...base, model: "gemini-3.5-flash-lite" });
    const b = computePromptHash({ ...base, model: "gemini-3.8-flash" });

    assert.notEqual(a, b);
  });

  it("changes the prompt hash when a prompt or ICP changes", () => {
    const icpHash = computeIcpHash(ICP);
    const base = {
      companyPrompt: "company",
      titlePrompt: "title",
      model: "gemini-3.5-flash-lite",
      icpHash,
    };

    assert.notEqual(
      computePromptHash(base),
      computePromptHash({ ...base, companyPrompt: "company changed" }),
    );
    assert.notEqual(
      computePromptHash(base),
      computePromptHash({ ...base, icpHash: "different-icp" }),
    );
  });

  it("includes the AI schema version in the prompt hash", () => {
    const base = {
      companyPrompt: "company",
      titlePrompt: "title",
      model: "gemini-3.5-flash-lite",
      icpHash: computeIcpHash(ICP),
    };

    // The default schema version is AI_SCHEMA_VERSION.
    assert.equal(
      computePromptHash(base),
      computePromptHash({ ...base, schemaVersion: AI_SCHEMA_VERSION }),
    );

    // Changing the AI schema version changes the hash, invalidating cached
    // results produced under the older schema.
    assert.notEqual(
      computePromptHash({ ...base, schemaVersion: "v1" }),
      computePromptHash({ ...base, schemaVersion: "v2" }),
    );
  });

  it("derives distinct cache namespaces per stage", () => {
    const promptHash = computePromptHash({
      companyPrompt: "company",
      titlePrompt: "title",
      model: "gemini-3.5-flash-lite",
      icpHash: computeIcpHash(ICP),
    });

    assert.notEqual(
      stagePromptHash(promptHash, "company_fit"),
      stagePromptHash(promptHash, "title_fit"),
    );
  });
});
