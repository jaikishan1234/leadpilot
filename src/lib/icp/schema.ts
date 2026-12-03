import { z } from "zod";

/**
 * Structured ICP extracted from the uploaded PDF.
 *
 * All fields are optional at the storage boundary so partial or older ICP
 * data still parses. The prompt builder and validation report decide which
 * fields are required for a good run.
 */
export const icpDataSchema = z.object({
  organization: z.string().nullable().default(null),
  icpVersion: z.string().nullable().default(null),
  company: z.string().nullable().default(null),
  domain: z.string().nullable().default(null),
  companyDescription: z.string().nullable().default(null),
  leadMagnet: z.string().nullable().default(null),
  segment: z.string().nullable().default(null),
  bestFitSegments: z.array(z.string()).default([]),
  description: z.string().nullable().default(null),
  industry: z.string().nullable().default(null),
  niche: z.string().nullable().default(null),
  subNiche: z.string().nullable().default(null),
  pains: z.array(z.string()).default([]),
  solutions: z.array(z.string()).default([]),
  valueProp: z.string().nullable().default(null),
  headcountRanges: z.array(z.string()).default([]),
  targetLocations: z.array(z.string()).default([]),
  primaryBuyerTitles: z.array(z.string()).default([]),
  secondaryBuyerTitles: z.array(z.string()).default([]),
  positiveSignals: z.array(z.string()).default([]),
  negativeSignals: z.array(z.string()).default([]),
  disqualifyingSignals: z.array(z.string()).default([]),
});

export type IcpData = z.infer<typeof icpDataSchema>;

export const EMPTY_ICP: IcpData = icpDataSchema.parse({});

export interface IcpWarning {
  field: keyof IcpData | "general";
  message: string;
}

const REQUIRED_TEXT_FIELDS: Array<{
  field: keyof IcpData;
  label: string;
}> = [
  { field: "companyDescription", label: "company description" },
  { field: "industry", label: "industry" },
  { field: "segment", label: "target segment" },
];

const REQUIRED_LIST_FIELDS: Array<{
  field: keyof IcpData;
  label: string;
}> = [
  { field: "headcountRanges", label: "headcount ranges" },
  { field: "targetLocations", label: "target locations" },
  { field: "primaryBuyerTitles", label: "primary buyer titles" },
];

/** Return warnings for fields that materially weaken the generated prompts. */
export function findIcpWarnings(data: IcpData): IcpWarning[] {
  const warnings: IcpWarning[] = [];

  for (const { field, label } of REQUIRED_TEXT_FIELDS) {
    const value = data[field];
    if (typeof value !== "string" || value.trim() === "") {
      warnings.push({
        field,
        message: `The ${label} was not found in the ICP PDF.`,
      });
    }
  }

  for (const { field, label } of REQUIRED_LIST_FIELDS) {
    const value = data[field];
    if (!Array.isArray(value) || value.length === 0) {
      warnings.push({
        field,
        message: `No ${label} were found in the ICP PDF.`,
      });
    }
  }

  if (data.bestFitSegments.length === 0) {
    warnings.push({
      field: "bestFitSegments",
      message: "No best-fit segments were found in the ICP PDF.",
    });
  }

  if (
    data.positiveSignals.length === 0 &&
    data.negativeSignals.length === 0 &&
    data.disqualifyingSignals.length === 0
  ) {
    warnings.push({
      field: "general",
      message: "No fit signals were found in the ICP PDF.",
    });
  }

  return warnings;
}

export function isIcpUsable(data: IcpData): boolean {
  return (
    Boolean(data.companyDescription?.trim()) &&
    Boolean(data.segment?.trim() || data.bestFitSegments.length > 0) &&
    Boolean(data.industry?.trim()) &&
    data.headcountRanges.length > 0 &&
    data.targetLocations.length > 0 &&
    data.primaryBuyerTitles.length > 0
  );
}

/**
 * Return actionable usability issues for an ICP, or an empty array when the
 * ICP is usable for qualification. Reuses the same checks as `isIcpUsable`
 * so the two stay in sync. Each issue names the missing field and what to
 * supply, so the user can fix the ICP PDF or re-extract it.
 */
export function findIcpUsabilityIssues(data: IcpData): {
  field: keyof IcpData | "general";
  message: string;
}[] {
  const issues: { field: keyof IcpData | "general"; message: string }[] = [];

  if (!data.companyDescription?.trim()) {
    issues.push({
      field: "companyDescription",
      message:
        "The ICP is missing a company description. Re-extract the ICP PDF or edit the prompts to supply one.",
    });
  }

  if (!data.segment?.trim() && data.bestFitSegments.length === 0) {
    issues.push({
      field: "segment",
      message:
        "The ICP is missing a target segment or best-fit segments. Re-extract the ICP PDF to include them.",
    });
  }

  if (!data.industry?.trim()) {
    issues.push({
      field: "industry",
      message:
        "The ICP is missing an industry. Re-extract the ICP PDF or edit the prompts to supply one.",
    });
  }

  if (data.headcountRanges.length === 0) {
    issues.push({
      field: "headcountRanges",
      message:
        "The ICP is missing target headcount ranges. Re-extract the ICP PDF to include them.",
    });
  }

  if (data.targetLocations.length === 0) {
    issues.push({
      field: "targetLocations",
      message:
        "The ICP is missing target locations. Re-extract the ICP PDF to include them.",
    });
  }

  if (data.primaryBuyerTitles.length === 0) {
    issues.push({
      field: "primaryBuyerTitles",
      message:
        "The ICP is missing primary buyer titles. Re-extract the ICP PDF to include them.",
    });
  }

  return issues;
}
