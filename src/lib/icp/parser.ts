/**
 * Deterministic parser for the supplied ICP layout.
 *
 * The reference PDF uses uppercase section headings followed by one or more
 * value lines. This parser handles that layout without calling an LLM; the
 * service layer can fall back to structured extraction for other layouts.
 */

import {
  findIcpWarnings,
  icpDataSchema,
  type IcpData,
  type IcpWarning,
} from "./schema.ts";

type IcpField = keyof IcpData;

interface HeadingRule {
  heading: string;
  field: IcpField;
  list: boolean;
  /** Split list values on commas (segments, locations, titles). */
  commaSeparated?: boolean;
}

const HEADING_RULES: HeadingRule[] = [
  { heading: "COMPANY DESCRIPTION", field: "companyDescription", list: false },
  { heading: "BEST-FIT SEGMENTS", field: "bestFitSegments", list: true, commaSeparated: true },
  { heading: "DISQUALIFYING SIGNALS", field: "disqualifyingSignals", list: true },
  { heading: "PRIMARY BUYER TITLES", field: "primaryBuyerTitles", list: true, commaSeparated: true },
  { heading: "SECONDARY BUYER TITLES", field: "secondaryBuyerTitles", list: true, commaSeparated: true },
  { heading: "POSITIVE FIT SIGNALS", field: "positiveSignals", list: true },
  { heading: "NEGATIVE FIT SIGNALS", field: "negativeSignals", list: true },
  { heading: "TARGET LOCATION", field: "targetLocations", list: true, commaSeparated: true },
  { heading: "ICP VERSION", field: "icpVersion", list: false },
  { heading: "LEAD MAGNET", field: "leadMagnet", list: false },
  { heading: "ORGANIZATION", field: "organization", list: false },
  { heading: "SUB-NICHE", field: "subNiche", list: false },
  { heading: "HEADCOUNT", field: "headcountRanges", list: true, commaSeparated: true },
  { heading: "DESCRIPTION", field: "description", list: false },
  { heading: "SOLUTIONS", field: "solutions", list: true },
  { heading: "INDUSTRY", field: "industry", list: false },
  { heading: "DOMAIN", field: "domain", list: false },
  { heading: "COMPANY", field: "company", list: false },
  { heading: "VALUE PROP", field: "valueProp", list: false },
  { heading: "PAINS", field: "pains", list: true },
  { heading: "NICHE", field: "niche", list: false },
];

// Longest headings first so "COMPANY DESCRIPTION" wins over "COMPANY", and
// "SUB-NICHE" wins over "NICHE".
const SORTED_RULES = [...HEADING_RULES].sort(
  (a, b) => b.heading.length - a.heading.length,
);

const IGNORED_HEADINGS = [
  "FIRMOGRAPHICS",
  "DECISION MAKERS",
  "ICP SUMMARY",
];

function normalizeHeading(value: string): string {
  return value
    .replace(/[^A-Za-z0-9]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

function matchHeading(line: string): { rule: HeadingRule; remainder: string } | null {
  for (const rule of SORTED_RULES) {
    // Build a tolerant matcher: heading words separated by any non-alphanumeric
    // characters, followed by either the end of the line or a colon/value.
    const words = rule.heading.split(/[\s-]+/).filter(Boolean);
    const pattern = new RegExp(
      `^\\s*${words.map((word) => word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("[^A-Za-z0-9]+")}\\s*:?\\s*(.*)$`,
      "i",
    );
    const match = line.match(pattern);
    if (match) {
      return { rule, remainder: match[1]?.trim() ?? "" };
    }
  }
  return null;
}

function isIgnoredHeading(line: string): boolean {
  const normalized = normalizeHeading(line);
  return IGNORED_HEADINGS.some(
    (heading) => normalized === heading.toLowerCase(),
  );
}

function cleanValue(value: string): string {
  return value.replace(/\s+/g, " ").trim();
}

function cleanListValue(value: string): string {
  return cleanValue(value).replace(/[.;]+$/g, "").trim();
}

function splitList(rule: HeadingRule, lines: string[]): string[] {
  const values: string[] = [];

  // A comma-separated value can wrap across PDF lines (for example
  // "E-commerce &\nShipping"). Join the section first so a wrapped value is
  // not split into two entries.
  const sourceLines = rule.commaSeparated
    ? [lines.map((line) => cleanValue(line)).filter(Boolean).join(" ")]
    : lines;

  for (const line of sourceLines) {
    const clean = cleanValue(line);
    if (!clean) continue;

    if (rule.commaSeparated) {
      for (const part of clean.split(/[,;]+/)) {
        const item = cleanListValue(part);
        if (item) values.push(item);
      }
    } else {
      const item = cleanListValue(clean);
      if (item) values.push(item);
    }
  }

  // De-duplicate while preserving document order.
  return [...new Set(values)];
}

export interface ParsedIcp {
  data: IcpData;
  warnings: IcpWarning[];
}

/**
 * Parse the reference-style ICP text. Never throws on missing fields; instead
 * returns warnings so the caller can decide whether to use an LLM fallback.
 */
export function parseIcpText(text: string): ParsedIcp {
  const lines = text
    .replace(/^\uFEFF/, "")
    .split(/\r?\n/)
    .map((line) => line.trim());

  const buffers = new Map<IcpField, string[]>();
  let current: HeadingRule | null = null;
  let inlineSegment: string | null = null;

  for (const line of lines) {
    if (!line) continue;

    // "Segment: Market Research & Consulting Firms" appears in the summary
    // block and is not a standalone heading.
    const segmentMatch = line.match(/^segment\s*:\s*(.+)$/i);
    if (segmentMatch) {
      inlineSegment = cleanValue(segmentMatch[1]);
      current = null;
      continue;
    }

    const heading = matchHeading(line);
    if (heading) {
      current = heading.rule;
      if (heading.remainder) {
        const existing = buffers.get(current.field) ?? [];
        existing.push(heading.remainder);
        buffers.set(current.field, existing);
      }
      continue;
    }

    if (isIgnoredHeading(line)) {
      current = null;
      continue;
    }

    if (current) {
      const existing = buffers.get(current.field) ?? [];
      existing.push(line);
      buffers.set(current.field, existing);
    }
  }

  const raw: Record<string, unknown> = {};

  for (const rule of HEADING_RULES) {
    const values = buffers.get(rule.field);
    if (!values || values.length === 0) continue;

    if (rule.list) {
      raw[rule.field] = splitList(rule, values);
    } else {
      raw[rule.field] = cleanValue(values.join(" "));
    }
  }

  if (inlineSegment) {
    raw.segment = inlineSegment;
  }

  const parsed = icpDataSchema.parse(raw);

  // The detailed segment in the summary is the campaign's default segment.
  if (!parsed.segment) {
    parsed.segment =
      parsed.subNiche ?? parsed.bestFitSegments[0] ?? null;
  }

  return {
    data: parsed,
    warnings: findIcpWarnings(parsed),
  };
}
