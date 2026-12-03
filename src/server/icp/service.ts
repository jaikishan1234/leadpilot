import "server-only";

import { extractText, getDocumentProxy } from "unpdf";

import {
  buildGeneratedPrompts,
  computeIcpHash,
  computePromptHash,
  effectiveCompanyPrompt,
  effectiveTitlePrompt,
} from "@/lib/icp/prompts";
import {
  findIcpWarnings,
  icpDataSchema,
  isIcpUsable,
  type IcpData,
} from "@/lib/icp/schema";
import { parseIcpText } from "@/lib/icp/parser";
import { generateStructured, getLlmModel, LlmRequestError } from "@/server/ai/gemini";
import {
  getCampaignById,
  updateCampaignIcp,
  updateCampaignPrompts,
} from "@/server/db/queries/campaigns";
import { getActiveJob } from "@/server/db/queries/jobs";
import { getCampaignFile } from "@/server/db/queries/files";
import type { Campaign } from "@/server/db/schema";
import { AppError } from "@/server/errors";
import { readStoredFileBytes } from "@/server/storage";

const MAX_PROMPT_LENGTH = 20_000;
const MAX_ICP_TEXT_FOR_LLM = 40_000;

/* -------------------------------------------------------------------------- */
/* LLM extraction fallback                                                     */
/* -------------------------------------------------------------------------- */

const STRING_ICP_FIELDS = [
  "organization",
  "icpVersion",
  "company",
  "domain",
  "companyDescription",
  "leadMagnet",
  "segment",
  "description",
  "industry",
  "niche",
  "subNiche",
  "valueProp",
] as const;

const ARRAY_ICP_FIELDS = [
  "bestFitSegments",
  "pains",
  "solutions",
  "headcountRanges",
  "targetLocations",
  "primaryBuyerTitles",
  "secondaryBuyerTitles",
  "positiveSignals",
  "negativeSignals",
  "disqualifyingSignals",
] as const;

const ICP_EXTRACTION_JSON_SCHEMA: Record<string, unknown> = {
  type: "object",
  additionalProperties: false,
  required: [...STRING_ICP_FIELDS, ...ARRAY_ICP_FIELDS],
  properties: {
    ...Object.fromEntries(
      STRING_ICP_FIELDS.map((field) => [field, { type: "string" }]),
    ),
    ...Object.fromEntries(
      ARRAY_ICP_FIELDS.map((field) => [
        field,
        { type: "array", items: { type: "string" } },
      ]),
    ),
  },
};

const ICP_EXTRACTION_SYSTEM = `You extract a structured Ideal Customer Profile (ICP) from a source document.
Return only JSON matching the requested schema. Use an empty string or empty array when the document does not state a value.
Do not invent facts. Preserve the document's wording for descriptions, pains, solutions, and signals.
For "segment", use the single best-fit segment the document is focused on, if one is named.
For "headcountRanges", return the stated ranges exactly (for example "51-100").
For titles, locations, and segments, return each distinct value once.`;

function mergeIcp(primary: IcpData, fallback: IcpData): IcpData {
  const merged: IcpData = { ...primary };

  for (const field of STRING_ICP_FIELDS) {
    const current = merged[field];
    const next = fallback[field];
    if ((!current || !current.trim()) && next?.trim()) {
      merged[field] = next;
    }
  }

  for (const field of ARRAY_ICP_FIELDS) {
    if (merged[field].length === 0 && fallback[field].length > 0) {
      merged[field] = fallback[field];
    }
  }

  return icpDataSchema.parse(merged);
}

async function extractIcpWithLlm(text: string): Promise<IcpData> {
  const { data } = await generateStructured({
    system: ICP_EXTRACTION_SYSTEM,
    user: `Extract the ICP from this document:\n\n${text.slice(0, MAX_ICP_TEXT_FOR_LLM)}`,
    schemaName: "icp_extraction",
    jsonSchema: ICP_EXTRACTION_JSON_SCHEMA,
    validate: (value) => icpDataSchema.parse(value),
  });

  return data;
}

/* -------------------------------------------------------------------------- */
/* PDF text                                                                    */
/* -------------------------------------------------------------------------- */

async function readIcpText(pathname: string): Promise<string> {
  let bytes: Uint8Array;
  try {
    bytes = await readStoredFileBytes(pathname);
  } catch {
    throw new AppError(
      "FILE_NOT_FOUND",
      "The ICP PDF could not be read. Upload it again on the Files tab.",
    );
  }

  try {
    const pdf = await getDocumentProxy(bytes);
    const extracted = await extractText(pdf, { mergePages: true });
    const text = Array.isArray(extracted.text)
      ? extracted.text.join("\n")
      : extracted.text;

    if (!text || !text.trim()) {
      throw new AppError(
        "VALIDATION_ERROR",
        "This PDF has no extractable text. Please upload a text-based PDF.",
      );
    }

    return text;
  } catch (error) {
    if (error instanceof AppError) throw error;
    throw new AppError(
      "VALIDATION_ERROR",
      "This PDF could not be read as text. Please upload a text-based PDF.",
    );
  }
}

/* -------------------------------------------------------------------------- */
/* Prompt state helpers                                                        */
/* -------------------------------------------------------------------------- */

function promptHashFor(input: {
  companyPromptBody: string;
  titlePromptBody: string;
  model: string;
  icp: IcpData;
}): string {
  return computePromptHash({
    companyPrompt: effectiveCompanyPrompt(input.companyPromptBody),
    titlePrompt: effectiveTitlePrompt(input.titlePromptBody),
    model: input.model,
    icpHash: computeIcpHash(input.icp),
  });
}

function isDirty(campaign: Campaign, nextHash: string): boolean {
  return Boolean(
    campaign.promptHashUsed && campaign.promptHashUsed !== nextHash,
  );
}

/* -------------------------------------------------------------------------- */
/* Public API                                                                  */
/* -------------------------------------------------------------------------- */

export interface IcpExtractionResult {
  campaign: Campaign;
  warnings: string[];
  usedLlmFallback: boolean;
  promptsGenerated: boolean;
}

/**
 * Extract the campaign's ICP PDF, parse it deterministically, fall back to the
 * LLM only when required fields are missing, then persist the text/data and
 * generated prompts. This is an explicit action so uploading a PDF never
 * silently spends tokens.
 */
export async function extractIcpForCampaign(
  campaignId: string,
  options: { regeneratePrompts?: boolean } = {},
): Promise<IcpExtractionResult> {
  const campaign = await getCampaignById(campaignId);
  if (!campaign) {
    throw new AppError("CAMPAIGN_NOT_FOUND", "Campaign not found.");
  }

  // Fail fast if an import or qualification job is active, before doing any
  // file I/O or extraction work. The persistence stage is separately guarded
  // by the advisory lock in updateCampaignIcp().
  const activeJob = await getActiveJob(campaignId);
  if (activeJob) {
    throw new AppError(
      "CONFLICT",
      "Cannot extract ICP while an import or qualification job is in progress. Wait for it to finish and try again.",
    );
  }

  const file = await getCampaignFile(campaignId, "icp");
  if (!file) {
    throw new AppError(
      "FILE_NOT_FOUND",
      "Upload an ICP PDF before extracting the ICP.",
    );
  }

  const text = await readIcpText(file.pathname);
  const parsed = parseIcpText(text);
  let data = parsed.data;
  let usedLlmFallback = false;
  const extraWarnings: string[] = [];

  if (!isIcpUsable(data)) {
    usedLlmFallback = true;
    try {
      const fallback = await extractIcpWithLlm(text);
      data = mergeIcp(data, fallback);
    } catch (error) {
      if (error instanceof LlmRequestError && error.fatal) {
        throw error;
      }
      extraWarnings.push(
        `The ICP layout needed an LLM fallback, but extraction failed: ${
          error instanceof Error ? error.message : "unknown error"
        }. Review the parsed fields and edit the prompts if needed.`,
      );
    }
  }

  const warnings = [
    ...findIcpWarnings(data).map((warning) => warning.message),
    ...extraWarnings,
  ];

  const generated = buildGeneratedPrompts(data);
  const shouldGenerate =
    options.regeneratePrompts === true ||
    !campaign.companyPrompt?.trim() ||
    !campaign.titlePrompt?.trim();

  const companyBody = shouldGenerate
    ? generated.companyPrompt
    : campaign.companyPrompt!.trim();
  const titleBody = shouldGenerate
    ? generated.titlePrompt
    : campaign.titlePrompt!.trim();

  const promptHash = promptHashFor({
    companyPromptBody: companyBody,
    titlePromptBody: titleBody,
    model: getLlmModel(),
    icp: data,
  });

  const updated = await updateCampaignIcp(campaignId, {
    icpText: text,
    icpData: data as unknown as Record<string, unknown>,
    targetSegment: data.segment ?? data.subNiche ?? data.bestFitSegments[0] ?? null,
    icpWarnings: warnings,
    companyPrompt: companyBody,
    titlePrompt: titleBody,
    promptHash,
    promptVersion: shouldGenerate && campaign.companyPrompt
      ? campaign.promptVersion + 1
      : campaign.promptVersion,
    promptsDirty: isDirty(campaign, promptHash),
  });

  if (!updated) {
    throw new AppError("CAMPAIGN_NOT_FOUND", "Campaign not found.");
  }

  return {
    campaign: updated,
    warnings,
    usedLlmFallback,
    promptsGenerated: shouldGenerate,
  };
}

function requireIcp(campaign: Campaign): IcpData {
  const parsed = icpDataSchema.safeParse(campaign.icpData ?? {});
  if (!parsed.success) {
    throw new AppError(
      "VALIDATION_ERROR",
      "The campaign has no valid ICP data. Extract the ICP PDF first.",
    );
  }
  return parsed.data;
}

/** Regenerate both prompts from the stored ICP, replacing any edits. */
export async function regeneratePromptsForCampaign(
  campaignId: string,
): Promise<Campaign> {
  const campaign = await getCampaignById(campaignId);
  if (!campaign) {
    throw new AppError("CAMPAIGN_NOT_FOUND", "Campaign not found.");
  }

  const icp = requireIcp(campaign);
  const generated = buildGeneratedPrompts(icp);
  const promptHash = promptHashFor({
    companyPromptBody: generated.companyPrompt,
    titlePromptBody: generated.titlePrompt,
    model: getLlmModel(),
    icp,
  });

  const updated = await updateCampaignPrompts(campaignId, {
    companyPrompt: generated.companyPrompt,
    titlePrompt: generated.titlePrompt,
    promptHash,
    promptVersion: campaign.promptVersion + 1,
    promptsDirty: isDirty(campaign, promptHash),
  });

  if (!updated) {
    throw new AppError("CAMPAIGN_NOT_FOUND", "Campaign not found.");
  }

  return updated;
}

/** Save user-edited prompt bodies and recompute the version/hash. */
export async function savePromptsForCampaign(input: {
  campaignId: string;
  companyPrompt: string;
  titlePrompt: string;
}): Promise<Campaign> {
  const companyPrompt = input.companyPrompt.trim();
  const titlePrompt = input.titlePrompt.trim();

  if (!companyPrompt || !titlePrompt) {
    throw new AppError(
      "VALIDATION_ERROR",
      "Both prompts must contain instructions. Use Reset to generated if you want the defaults back.",
    );
  }

  if (
    companyPrompt.length > MAX_PROMPT_LENGTH ||
    titlePrompt.length > MAX_PROMPT_LENGTH
  ) {
    throw new AppError(
      "VALIDATION_ERROR",
      `Each prompt must be ${MAX_PROMPT_LENGTH.toLocaleString()} characters or fewer.`,
    );
  }

  const campaign = await getCampaignById(input.campaignId);
  if (!campaign) {
    throw new AppError("CAMPAIGN_NOT_FOUND", "Campaign not found.");
  }

  const icp = requireIcp(campaign);
  const promptHash = promptHashFor({
    companyPromptBody: companyPrompt,
    titlePromptBody: titlePrompt,
    model: getLlmModel(),
    icp,
  });

  const updated = await updateCampaignPrompts(input.campaignId, {
    companyPrompt,
    titlePrompt,
    promptHash,
    promptVersion: campaign.promptVersion + 1,
    promptsDirty: isDirty(campaign, promptHash),
  });

  if (!updated) {
    throw new AppError("CAMPAIGN_NOT_FOUND", "Campaign not found.");
  }

  return updated;
}

