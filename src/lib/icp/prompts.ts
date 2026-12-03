/**
 * Deterministic prompt generation from the structured ICP.
 *
 * The editable body is stored on the campaign. The output-format suffix is
 * appended at request time and is never editable, so a saved prompt cannot
 * accidentally break JSON parsing.
 */

import { hashObject, sha256 } from "../hash.ts";
import { AI_SCHEMA_VERSION } from "../ai/schema-version.ts";
import type { IcpData } from "./schema.ts";

export const PROMPT_SCHEMA_VERSION = "v1";

const OUTPUT_SUFFIX = `IMPORTANT OUTPUT FORMAT
Return only valid JSON. Do not wrap it in markdown fences and do not add commentary.
The JSON must have exactly this shape:
{"results":[{"key":"<the requested key>","fit":"fit"|"no_fit","confidence":<number between 0 and 1>,"reason":"<short reason>"}]}
Include every requested key exactly once. Do not return extra keys and do not omit keys.
"fit" must be exactly "fit" or "no_fit".`;

function list(values: string[], fallback = "Not specified"): string {
  return values.length > 0 ? values.join("; ") : fallback;
}

function text(value: string | null, fallback = "Not specified"): string {
  return value?.trim() ? value.trim() : fallback;
}

export function buildCompanyPromptBody(icp: IcpData): string {
  return `You qualify companies for a B2B lead list against a customer's Ideal Customer Profile (ICP).

ICP CONTEXT
- Organization: ${text(icp.organization)}
- Target segment: ${text(icp.segment ?? icp.subNiche)}
- Best-fit segments: ${list(icp.bestFitSegments)}
- Industry: ${text(icp.industry)}
- Niche: ${text(icp.niche)}
- Sub-niche: ${text(icp.subNiche)}
- Target headcount ranges: ${list(icp.headcountRanges)}
- Target locations: ${list(icp.targetLocations)}
- Company description: ${text(icp.companyDescription ?? icp.description)}
- Pains addressed: ${list(icp.pains)}
- Solutions offered: ${list(icp.solutions)}
- Value proposition: ${text(icp.valueProp)}
- Positive fit signals: ${list(icp.positiveSignals)}
- Negative fit signals: ${list(icp.negativeSignals)}
- Disqualifying signals: ${list(icp.disqualifyingSignals)}

INPUT
You will receive a JSON object shaped like {"companies":[...]}.
Each company has a stable "key" plus the company data available in the CSV.

DECISION RULES
1. Return "fit" only when the company's segment and firmographics plausibly align with the ICP.
2. A company outside the target headcount ranges or target locations is "no_fit".
3. A disqualifying signal is "no_fit".
4. Do not invent facts that are not in the supplied data. If the data is missing or ambiguous, choose "no_fit" and explain the gap.
5. Treat clearly equivalent industry language as a match, but do not stretch a clear mismatch.
6. Keep each reason short, specific, and grounded in the supplied fields.
7. Use the supplied company "key" unchanged in the response.`;
}

export function buildTitlePromptBody(icp: IcpData): string {
  return `You qualify job titles for a B2B lead list against a customer's Ideal Customer Profile (ICP).

ICP CONTEXT
- Organization: ${text(icp.organization)}
- Target segment: ${text(icp.segment ?? icp.subNiche)}
- Best-fit segments: ${list(icp.bestFitSegments)}
- Primary buyer titles: ${list(icp.primaryBuyerTitles)}
- Secondary buyer titles: ${list(icp.secondaryBuyerTitles)}
- Target headcount ranges: ${list(icp.headcountRanges)}
- Target locations: ${list(icp.targetLocations)}

INPUT
You will receive a JSON object shaped like {"titles":[...]}.
Each title has a stable "key", the original title, and (when available) seniority and department.

DECISION RULES
1. Return "fit" for decision-makers and senior individual contributors in the functions that buy or own this offer, especially sales, marketing, strategy, revenue, and partnerships.
2. Consider equivalent titles and abbreviations. A title that clearly owns the relevant function is a fit even if the wording differs.
3. Do not fit unrelated functions such as engineering, finance, legal, support, or operations unless the title explicitly owns the ICP's buying function.
4. Very junior titles are "no_fit" unless the supplied seniority clearly indicates ownership.
5. Do not invent facts. If the title is ambiguous or the data is missing, choose "no_fit" and explain the gap.
6. Keep each reason short, specific, and grounded in the supplied fields.
7. Use the supplied title "key" unchanged in the response.`;
}

export function buildGeneratedPrompts(icp: IcpData): {
  companyPrompt: string;
  titlePrompt: string;
} {
  return {
    companyPrompt: buildCompanyPromptBody(icp),
    titlePrompt: buildTitlePromptBody(icp),
  };
}

export function effectiveCompanyPrompt(body: string): string {
  return `${body.trim()}\n\n${OUTPUT_SUFFIX}`;
}

export function effectiveTitlePrompt(body: string): string {
  return `${body.trim()}\n\n${OUTPUT_SUFFIX}`;
}

export function computeIcpHash(icp: IcpData): string {
  return hashObject(icp);
}

/**
 * The hash covers both editable prompts, the exact model, the schema version,
 * and the ICP. Any of those changing produces a different cache namespace.
 */
export function computePromptHash(input: {
  companyPrompt: string;
  titlePrompt: string;
  model: string;
  icpHash: string;
  schemaVersion?: string;
}): string {
  return sha256(
    [
      input.companyPrompt.trim(),
      input.titlePrompt.trim(),
      input.model,
      input.schemaVersion ?? AI_SCHEMA_VERSION,
      input.icpHash,
    ].join("\n---\n"),
  );
}

/** Stage-specific cache namespace derived from the run prompt hash. */
export function stagePromptHash(promptHash: string, stage: string): string {
  return sha256(`${promptHash}:${stage}`);
}
