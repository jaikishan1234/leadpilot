/**
 * Pure mapping functions for CSV import.
 *
 * These functions convert normalized leads/issues into database insert rows.
 * They have no database or `@/` alias dependencies, so they can be tested
 * directly with the Node test runner.
 */

import { registrableDomain } from "../../lib/domain.ts";
import { parseCsv } from "../../lib/import/csv.ts";
import {
  normalizeLeads,
  normalizeTitleKey,
} from "../../lib/import/normalize.ts";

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
  const companyNameForKey = lead.cleanedCompanyName ?? lead.company;
  const companyKey =
    registrableDomain(lead.companyDomain) ??
    (companyNameForKey
      ? companyNameForKey.toLowerCase().replace(/[^a-z0-9]+/g, "")
      : null);

  return {
    campaignId,
    rowNumber: lead.rowNumber ?? rowNumber,
    emailOriginal: lead.email ?? null,
    emailNormalized: lead.emailNormalized ?? "",
    firstName: lead.firstName ?? null,
    lastName: lead.lastName ?? null,
    fullName: lead.fullName ?? null,
    cleanedFullName: lead.cleanedFullName ?? null,
    cleanedFirstName: lead.cleanedFirstName ?? null,
    cleanedLastName: lead.cleanedLastName ?? null,
    title: lead.title ?? null,
    titleKey: normalizeTitleKey(lead.title),
    seniority: lead.seniority ?? null,
    department: lead.department ?? null,
    companyName: lead.company ?? null,
    cleanedCompanyName: lead.cleanedCompanyName ?? null,
    companyKey: companyKey ?? null,
    companyWebsite: lead.website ?? null,
    companyDomain: lead.companyDomain ?? null,
    companyEmployeeCountRange: lead.employeeCountRange ?? null,
    companyEmployeeCount: lead.employeeCount ?? null,
    companyIndustry: lead.industry ?? null,
    companyIndustryTags: lead.industryTags ?? null,
    companyProductsServices: lead.productsServices ?? null,
    companyDescription: lead.companyDescription ?? null,
    companySeoDescription: lead.companySeoDescription ?? null,
    personCountry: lead.personCountry ?? null,
    personState: lead.personState ?? null,
    personCity: lead.personCity ?? null,
    companyCountry: lead.companyCountry ?? null,
    companyState: lead.companyState ?? null,
    companyCity: lead.companyCity ?? null,
    companyAnnualRevenue: lead.annualRevenue ?? null,
    companyTotalFunding: lead.totalFunding ?? null,
    companyLastFundingType: lead.lastFundingType ?? null,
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
