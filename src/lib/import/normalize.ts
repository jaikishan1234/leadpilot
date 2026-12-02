/**
 * Lead normalization for CSV imports.
 *
 * Maps CSV header aliases to canonical lead fields, normalizes and validates
 * values, and flags blank/malformed/duplicate emails. Pure and independent of
 * database access.
 */

import { canonicalHeaderKey } from "./headers.ts";
import type { CsvRow } from "./csv.ts";

/* ------------------------------------------------------------------ */
/* Canonical field names                                              */
/* ------------------------------------------------------------------ */

/**
 * Canonical fields produced by normalization. These align with the Drizzle
 * `leads` schema where practical (`rawData` carries the full original row).
 */
export interface NormalizedLead {
  /** Original (trimmed) email value from the CSV. */
  email: string | null;
  /** Trimmed and lowercased email. `null` when blank or absent. */
  emailNormalized: string | null;
  /** Whether the email passed practical format validation. */
  emailValid: boolean;
  firstName: string | null;
  lastName: string | null;
  fullName: string | null;
  title: string | null;
  company: string | null;
  website: string | null;
  companyDomain: string | null;
  industry: string | null;
  country: string | null;
  state: string | null;
  city: string | null;
  employeeCount: number | null;
  employeeCountRange: string | null;
  linkedinUrl: string | null;
  /** The original CSV row, keyed by original (trimmed) header name. */
  rawData: Record<string, string>;
  /** Issues detected for this row (blank_email, malformed_email, duplicate_email). */
  issues: LeadIssue[];
}

/**
 * Intermediate per-row normalization state used across the two-pass algorithm
 * (first pass normalizes values; second pass assigns duplicate-email issues).
 */
interface NormalizedRow {
  lead: NormalizedLead;
  rowNumber: number;
  email: string | null;
  emailNormalized: string | null;
  emailValid: boolean;
}

/**
 * A normalization issue, matching the `lead_issues.reason` enum values.
 */
export interface LeadIssue {
  rowNumber: number;
  reason: "blank_email" | "malformed_email" | "duplicate_email";
  email: string | null;
  message: string;
}

/**
 * Result of normalizing a set of parsed CSV rows.
 */
export interface NormalizeResult {
  leads: NormalizedLead[];
  issues: LeadIssue[];
  stats: {
    totalRows: number;
    acceptedLeads: number;
    blankEmails: number;
    malformedEmails: number;
    duplicateEmails: number;
  };
}

/* ------------------------------------------------------------------ */
/* Header alias mapping                                               */
/* ------------------------------------------------------------------ */

/**
 * Aliases for each canonical field. Keys are canonical header keys (see
 * `canonicalHeaderKey`): accents stripped, lowercased, non-alphanumerics
 * removed. Matching is therefore case-insensitive and tolerant of spaces,
 * underscores, hyphens, and periods.
 *
 * Priority breaks ties when several aliases match the same header (e.g.
 * "Company Name" outranks the generic "Company").
 */
interface FieldAlias {
  key: string;
  field: string;
  priority: number;
}

const FIELD_ALIASES: FieldAlias[] = [
  // Email
  { key: "email", field: "email", priority: 10 },
  { key: "emailaddress", field: "email", priority: 10 },
  { key: "contactemail", field: "email", priority: 9 },
  { key: "workemail", field: "email", priority: 8 },
  { key: "emailaddress1", field: "email", priority: 7 },

  // First name
  { key: "firstname", field: "firstName", priority: 10 },
  { key: "givenname", field: "firstName", priority: 8 },
  { key: "givennames", field: "firstName", priority: 7 },

  // Last name
  { key: "lastname", field: "lastName", priority: 10 },
  { key: "surname", field: "lastName", priority: 8 },
  { key: "familyname", field: "lastName", priority: 8 },

  // Full name
  { key: "fullname", field: "fullName", priority: 10 },
  { key: "name", field: "fullName", priority: 5 },
  { key: "contactname", field: "fullName", priority: 8 },
  { key: "personname", field: "fullName", priority: 7 },

  // Title / job title
  { key: "jobtitle", field: "title", priority: 10 },
  { key: "title", field: "title", priority: 9 },
  { key: "position", field: "title", priority: 7 },
  { key: "role", field: "title", priority: 6 },
  { key: "seniority", field: "title", priority: 5 },
  { key: "department", field: "title", priority: 4 },

  // Company / organization
  { key: "companyname", field: "company", priority: 10 },
  { key: "company", field: "company", priority: 9 },
  { key: "organization", field: "company", priority: 8 },
  { key: "org", field: "company", priority: 6 },
  { key: "businessname", field: "company", priority: 7 },
  { key: "companynameforemails", field: "company", priority: 9 },

  // Website
  { key: "website", field: "website", priority: 10 },
  { key: "companywebsite", field: "website", priority: 10 },
  { key: "companyurl", field: "website", priority: 9 },
  { key: "homepage", field: "website", priority: 7 },
  { key: "url", field: "website", priority: 6 },
  { key: "site", field: "website", priority: 5 },

  // Industry
  { key: "industry", field: "industry", priority: 10 },
  { key: "companyindustry", field: "industry", priority: 10 },
  { key: "sector", field: "industry", priority: 7 },

  // Country
  { key: "country", field: "country", priority: 10 },
  { key: "personcountry", field: "country", priority: 9 },
  { key: "companycountry", field: "country", priority: 8 },
  { key: "countrycode", field: "country", priority: 6 },

  // State
  { key: "state", field: "state", priority: 10 },
  { key: "personstate", field: "state", priority: 9 },
  { key: "companystate", field: "state", priority: 8 },
  { key: "region", field: "state", priority: 6 },

  // City
  { key: "city", field: "city", priority: 10 },
  { key: "personcity", field: "city", priority: 9 },
  { key: "companycity", field: "city", priority: 8 },

  // Generic location
  { key: "location", field: "location", priority: 8 },

  // Employee count
  { key: "employeecount", field: "employeeCount", priority: 10 },
  { key: "companysize", field: "employeeCount", priority: 10 },
  { key: "companyemployeecount", field: "employeeCount", priority: 10 },
  { key: "employees", field: "employeeCount", priority: 8 },
  { key: "headcount", field: "employeeCount", priority: 8 },
  { key: "companyheadcount", field: "employeeCount", priority: 8 },

  // LinkedIn
  { key: "linkedin", field: "linkedinUrl", priority: 10 },
  { key: "linkedinurl", field: "linkedinUrl", priority: 10 },
  { key: "linkedinprofile", field: "linkedinUrl", priority: 9 },
  { key: "linkedinprofileurl", field: "linkedinUrl", priority: 9 },
];
const ALIASES: FieldAlias[] = FIELD_ALIASES;

/**
 * Map a trimmed header name to a canonical field, or null if unknown.
 *
 * Picks the highest-priority alias whose canonical key matches the header's
 * canonical key.
 */
function mapHeader(header: string): string | null {
  const key = canonicalHeaderKey(header);
  let best: FieldAlias | null = null;
  for (const alias of ALIASES) {
    if (alias.key === key && (!best || alias.priority > best.priority)) {
      best = alias;
    }
  }
  return best ? best.field : null;
}

/* ------------------------------------------------------------------ */
/* Value normalization                                                */
/* ------------------------------------------------------------------ */

/** Practical email validation: local@domain.tld, no spaces. */
const EMAIL_REGEX = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

function trim(value: string | null | undefined): string | null {
  if (value === null || value === undefined) return null;
  const trimmed = value.trim();
  return trimmed.length === 0 ? null : trimmed;
}

function collapseWhitespace(value: string | null): string | null {
  if (value === null) return null;
  return value.replace(/\s+/g, " ").trim() || null;
}

function normalizeEmail(value: string | null): {
  email: string | null;
  emailNormalized: string | null;
  emailValid: boolean;
} {
  const email = trim(value);
  if (email === null) {
    return { email: null, emailNormalized: null, emailValid: false };
  }
  const emailNormalized = email.toLowerCase();
  const emailValid = EMAIL_REGEX.test(emailNormalized);
  return { email, emailNormalized, emailValid };
}

function normalizeCompany(value: string | null): string | null {
  return collapseWhitespace(value);
}

function normalizeWebsite(value: string | null): string | null {
  const trimmed = trim(value);
  if (trimmed === null) return null;

  let url = trimmed;
  // Strip scheme.
  url = url.replace(/^https?:\/\//i, "");
  // Strip authentication (user:pass@).
  url = url.replace(/^[^@\s]+@/, "");
  // Take the host portion (everything before the first /, ?, #).
  let hostEnd = url.length;
  const slash = url.indexOf("/");
  const query = url.indexOf("?");
  const fragment = url.indexOf("#");
  if (slash !== -1) hostEnd = Math.min(hostEnd, slash);
  if (query !== -1) hostEnd = Math.min(hostEnd, query);
  if (fragment !== -1) hostEnd = Math.min(hostEnd, fragment);
  const host = url.slice(0, hostEnd);
  if (!host) return null;

  // Strip port.
  const hostname = host.split(":")[0];

  // Strip leading www.
  const withoutWww = hostname.replace(/^www\./i, "");
  if (!withoutWww || withoutWww.includes(" ")) return null;

  // Conservative hostname validation: must contain a dot and only valid chars.
  if (!withoutWww.includes(".")) return null;
  if (!/^[a-z0-9.-]+$/i.test(withoutWww)) return null;
  if (withoutWww.startsWith(".") || withoutWww.endsWith(".")) return null;
  if (withoutWww.includes("..")) return null;

  return withoutWww.toLowerCase();
}

function normalizeEmployeeCount(value: string | null): {
  employeeCount: number | null;
  employeeCountRange: string | null;
} {
  const trimmed = trim(value);
  if (trimmed === null) {
    return { employeeCount: null, employeeCountRange: null };
  }

  // Exact integer (positive whole number).
  if (/^\d+$/.test(trimmed)) {
    return { employeeCount: Number.parseInt(trimmed, 10), employeeCountRange: null };
  }

  // Range like "50-100" or "50 - 100".
  const rangeMatch = trimmed.match(/^(\d+)\s*[-–—]\s*(\d+)$/);
  if (rangeMatch) {
    return {
      employeeCount: null,
      employeeCountRange: `${rangeMatch[1]}-${rangeMatch[2]}`,
    };
  }

  // Open-ended like "50+" or "50 plus".
  const plusMatch = trimmed.match(/^(\d+)\s*\+?\s*(plus)?$/i);
  if (plusMatch) {
    return {
      employeeCount: null,
      employeeCountRange: `${plusMatch[1]}+`,
    };
  }

  return { employeeCount: null, employeeCountRange: null };
}

/* ------------------------------------------------------------------ */
/* Name splitting                                                     */
/* ------------------------------------------------------------------ */

/**
 * Split a full name into first/last when first and last are absent.
 * First token -> first name; remaining tokens -> last name; single token
 * -> first name only.
 */
function splitFullName(fullName: string | null): {
  firstName: string | null;
  lastName: string | null;
} {
  const name = collapseWhitespace(fullName);
  if (name === null) return { firstName: null, lastName: null };

  const tokens = name.split(" ");
  if (tokens.length === 1) {
    return { firstName: tokens[0], lastName: null };
  }
  return {
    firstName: tokens[0],
    lastName: tokens.slice(1).join(" "),
  };
}

/* ------------------------------------------------------------------ */
/* Main normalization                                                 */
/* ------------------------------------------------------------------ */

/**
 * Normalize parsed CSV rows into leads.
 *
 * `rowNumbers` maps each row index to its 1-based spreadsheet row number
 * (header = 1, first data row = 2). `headers` are the original trimmed
 * header names, used to build `rawData`.
 */
export function normalizeLeads(
  rows: CsvRow[],
  headers: string[],
  rowNumbers: number[],
): NormalizeResult {
  const leads: NormalizedLead[] = [];

  // First pass: normalize each row and collect valid emails in order.
  const normalized: NormalizedRow[] = rows.map((row, index) => {
    const rowNumber = rowNumbers[index] ?? index + 2;
    const fields = mapRowToFields(row, headers);
    const { email, emailNormalized, emailValid } = normalizeEmail(fields.email);

    const lead: NormalizedLead = {
      email,
      emailNormalized,
      emailValid,
      firstName: fields.firstName,
      lastName: fields.lastName,
      fullName: fields.fullName,
      title: fields.title,
      company: fields.company ? normalizeCompany(fields.company) : null,
      website: fields.website,
      companyDomain: fields.website ? normalizeWebsite(fields.website) : null,
      industry: fields.industry,
      country: fields.country,
      state: fields.state,
      city: fields.city,
      employeeCount: fields.employeeCount,
      employeeCountRange: fields.employeeCountRange,
      linkedinUrl: fields.linkedinUrl,
      rawData: { ...row },
      issues: [],
    };

    // Split full name when first and last are missing.
    if ((lead.firstName === null || lead.firstName === "") && lead.fullName) {
      const split = splitFullName(lead.fullName);
      if (lead.firstName === null) lead.firstName = split.firstName;
      if (lead.lastName === null) lead.lastName = split.lastName;
    }

    return { lead, rowNumber, email, emailNormalized, emailValid };
  });

  // Determine duplicate emails among valid (non-blank, valid-format) emails.
  const firstOccurrence = new Map<string, number>(); // normalized email -> lead index
  normalized.forEach(({ emailNormalized, emailValid }, index) => {
    if (emailValid && emailNormalized !== null) {
      if (!firstOccurrence.has(emailNormalized)) {
        firstOccurrence.set(emailNormalized, index);
      }
    }
  });

  // Second pass: assign issues and count.
  let accepted = 0;
  let blankEmails = 0;
  let malformedEmails = 0;
  let duplicateEmails = 0;

  normalized.forEach(({ lead, rowNumber, email, emailNormalized, emailValid }, index) => {
    // Blank email.
    if (email === null) {
      lead.issues.push({
        rowNumber,
        reason: "blank_email",
        email: null,
        message: "The email address is blank or missing.",
      });
      blankEmails += 1;
      leads.push(lead);
      return;
    }

    // Malformed email.
    if (!emailValid) {
      lead.issues.push({
        rowNumber,
        reason: "malformed_email",
        email,
        message: `The email address "${email}" is not well-formed.`,
      });
      malformedEmails += 1;
      leads.push(lead);
      return;
    }

    // Duplicate email (among valid emails).
    if (firstOccurrence.get(emailNormalized!) !== index) {
      lead.issues.push({
        rowNumber,
        reason: "duplicate_email",
        email,
        message: `The email address "${email}" appears more than once in the file.`,
      });
      duplicateEmails += 1;
      leads.push(lead);
      return;
    }

    accepted += 1;
    leads.push(lead);
  });

  return {
    leads,
    issues: leads.flatMap((lead) => lead.issues),
    stats: {
      totalRows: rows.length,
      acceptedLeads: accepted,
      blankEmails,
      malformedEmails,
      duplicateEmails,
    },
  };
}

/**
 * Map a raw row's values to canonical fields using header alias matching.
 */
function mapRowToFields(
  row: CsvRow,
  headers: string[],
): {
  email: string | null;
  firstName: string | null;
  lastName: string | null;
  fullName: string | null;
  title: string | null;
  company: string | null;
  website: string | null;
  industry: string | null;
  country: string | null;
  state: string | null;
  city: string | null;
  employeeCount: number | null;
  employeeCountRange: string | null;
  linkedinUrl: string | null;
} {
  const values: Record<string, string | null> = {};

  for (let i = 0; i < headers.length; i += 1) {
    const header = headers[i];
    const field = mapHeader(header);
    if (!field) continue;
    // First match wins for a given field (headers are unique).
    if (values[field] !== undefined) continue;
    values[field] = row[header] ?? null;
  }

  const get = (field: string): string | null => values[field] ?? null;

  const employee = normalizeEmployeeCount(get("employeeCount"));

  return {
    email: get("email"),
    firstName: get("firstName"),
    lastName: get("lastName"),
    fullName: get("fullName"),
    title: get("title"),
    company: get("company"),
    website: get("website"),
    industry: get("industry"),
    country: get("country"),
    state: get("state"),
    city: get("city"),
    employeeCount: employee.employeeCount,
    employeeCountRange: employee.employeeCountRange,
    linkedinUrl: get("linkedinUrl"),
  };
}
