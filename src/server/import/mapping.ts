/**
 * Pure mapping functions for CSV import.
 *
 * These functions convert normalized leads/issues into database insert rows.
 * They have no database or `@/` alias dependencies, so they can be tested
 * directly with the Node test runner.
 */

import { parseCsv } from "../../lib/import/csv.ts";
import { normalizeLeads } from "../../lib/import/normalize.ts";

/**
 * A normalized issue with an optional parse_error reason.
 */
export interface ImportIssue {
  rowNumber: number;
  reason:
    | "blank_email"
    | "malformed_email"
    | "duplicate_email"
    | "parse_error";
  email: string | null;
  message: string;
}

/**
 * Map a normalized lead to a Drizzle `leads` insert row.
 */
export function mapLeadToInsert(
  campaignId: string,
  lead: ReturnType<typeof normalizeLeads>["leads"][number],
  rowNumber: number,
): Record<string, unknown> {
  const companyKey =
    lead.companyDomain ??
    (lead.company
      ? lead.company.toLowerCase().replace(/[^a-z0-9]+/g, "")
      : null);

  const titleKey = lead.title
    ? lead.title.toLowerCase().replace(/\s+/g, " ").trim()
    : null;

  return {
    campaignId,
    rowNumber,
    emailOriginal: lead.email ?? null,
    emailNormalized: lead.emailNormalized ?? "",
    firstName: lead.firstName ?? null,
    lastName: lead.lastName ?? null,
    fullName: lead.fullName ?? null,
    title: lead.title ?? null,
    titleKey,
    companyName: lead.company ?? null,
    companyKey: companyKey ?? null,
    companyWebsite: lead.website ?? null,
    companyDomain: lead.companyDomain ?? null,
    companyEmployeeCountRange: lead.employeeCountRange ?? null,
    companyEmployeeCount: lead.employeeCount ?? null,
    companyIndustry: lead.industry ?? null,
    companyCountry: lead.country ?? null,
    companyState: lead.state ?? null,
    companyCity: lead.city ?? null,
    status: "imported",
    rawData: lead.rawData,
  };
}

/**
 * Map a normalization or parse error issue to a Drizzle `lead_issues` insert row.
 */
export function mapIssueToInsert(
  campaignId: string,
  issue: ImportIssue,
): Record<string, unknown> {
  return {
    campaignId,
    rowNumber: issue.rowNumber,
    reason: issue.reason,
    email: issue.email ?? null,
    message: issue.message,
    rawRow: null,
  };
}

/**
 * Map a CSV parse error to an ImportIssue. Never produces row_number = 0.
 */
export function mapParseErrorToImportIssue(
  error: ReturnType<typeof parseCsv>["errors"][number],
): ImportIssue {
  // Row numbers are 1-based (header = 1). A null rowNumber means a
  // file-level error which should never reach this path; fall back to 1
  // (never 0) as a defensive minimum.
  return {
    rowNumber: error.rowNumber ?? 1,
    reason: "parse_error",
    email: null,
    message: error.message,
  };
}
