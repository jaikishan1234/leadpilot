/**
 * Lead normalization for CSV imports.
 *
 * Maps CSV header aliases to canonical lead fields, normalizes and validates
 * values, flags blank/malformed/duplicate emails, and produces cleaned
 * person/company names. Pure and independent of database access.
 */

import { canonicalHeaderKey } from "./headers.ts";
import type { CsvRow } from "./csv.ts";
import { cleanCompanyName, cleanPersonName } from "./clean.ts";

/* ------------------------------------------------------------------ */
/* Canonical field names                                              */
/* ------------------------------------------------------------------ */

/**
 * Canonical fields produced by normalization. These align with the Drizzle
 * `leads` schema where practical (`rawData` carries the full original row).
 */
export interface NormalizedLead {
  /** 1-based spreadsheet row number (header = 1). */
  rowNumber: number;
  /** Original (trimmed) email value from the CSV. */
  email: string | null;
  /** Trimmed and lowercased email. `null` when blank or absent. */
  emailNormalized: string | null;
  /** Whether the email passed practical format validation. */
  emailValid: boolean;
  firstName: string | null;
  lastName: string | null;
  fullName: string | null;
  cleanedFirstName: string | null;
  cleanedLastName: string | null;
  cleanedFullName: string | null;
  title: string | null;
  seniority: string | null;
  department: string | null;
  company: string | null;
  companyNameForEmails: string | null;
  cleanedCompanyName: string | null;
  website: string | null;
  companyDomain: string | null;
  industry: string | null;
  industryTags: string | null;
  productsServices: string | null;
  companyDescription: string | null;
  companySeoDescription: string | null;
  /** Person location (from Country/State/City). */
  personCountry: string | null;
  personState: string | null;
  personCity: string | null;
  /** Company location (from Company Country/State/City). */
  companyCountry: string | null;
  companyState: string | null;
  companyCity: string | null;
  /** Backwards-compatible generic location (person first, then company). */
  country: string | null;
  state: string | null;
  city: string | null;
  employeeCount: number | null;
  employeeCountRange: string | null;
  annualRevenue: string | null;
  totalFunding: string | null;
  lastFundingType: string | null;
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
 * Priority breaks ties when several aliases match the same header.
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

  // Seniority / department (kept separate from the title)
  { key: "seniority", field: "seniority", priority: 10 },
  { key: "department", field: "department", priority: 10 },

  // Company / organization
  { key: "companyname", field: "company", priority: 10 },
  { key: "companynameforemails", field: "companyNameForEmails", priority: 9 },
  { key: "company", field: "company", priority: 9 },
  { key: "organization", field: "company", priority: 8 },
  { key: "org", field: "company", priority: 6 },
  { key: "businessname", field: "company", priority: 7 },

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

  // Company detail fields
  { key: "companyindustrytags", field: "industryTags", priority: 10 },
  { key: "industrytags", field: "industryTags", priority: 9 },
  { key: "companyproductandservices", field: "productsServices", priority: 10 },
  { key: "companyproductsandservices", field: "productsServices", priority: 10 },
  { key: "productandservices", field: "productsServices", priority: 9 },
  { key: "productsandservices", field: "productsServices", priority: 9 },
  { key: "productsservices", field: "productsServices", priority: 8 },
  { key: "companydescription", field: "companyDescription", priority: 10 },
  { key: "companyseodescription", field: "companySeoDescription", priority: 10 },
  { key: "companyannualrevenue", field: "annualRevenue", priority: 10 },
  { key: "annualrevenue", field: "annualRevenue", priority: 8 },
  { key: "companytotalfunding", field: "totalFunding", priority: 10 },
  { key: "totalfunding", field: "totalFunding", priority: 8 },
  { key: "companylastfundingtype", field: "lastFundingType", priority: 10 },
  { key: "lastfundingtype", field: "lastFundingType", priority: 8 },

  // Person location
  { key: "country", field: "personCountry", priority: 10 },
  { key: "personcountry", field: "personCountry", priority: 10 },
  { key: "countrycode", field: "personCountry", priority: 6 },
  { key: "state", field: "personState", priority: 10 },
  { key: "personstate", field: "personState", priority: 10 },
  { key: "region", field: "personState", priority: 6 },
  { key: "city", field: "personCity", priority: 10 },
  { key: "personcity", field: "personCity", priority: 10 },

  // Company location
  { key: "companycountry", field: "companyCountry", priority: 10 },
  { key: "companystate", field: "companyState", priority: 10 },
  { key: "companycity", field: "companyCity", priority: 10 },

  // Generic location (not used for qualification)
  { key: "location", field: "location", priority: 8 },

  // Employee count: the sample's "Company Size" is the exact number and
  // "Company Employee Count" is the range. Keep them separate.
  { key: "companysize", field: "employeeCountExact", priority: 10 },
  { key: "employees", field: "employeeCountExact", priority: 8 },
  { key: "headcount", field: "employeeCountExact", priority: 8 },
  { key: "companyemployeecount", field: "employeeCountRange", priority: 10 },
  { key: "employeecount", field: "employeeCountGeneric", priority: 10 },
  { key: "companyheadcount", field: "employeeCountGeneric", priority: 8 },

  // LinkedIn
  { key: "linkedin", field: "linkedinUrl", priority: 10 },
  { key: "linkedinurl", field: "linkedinUrl", priority: 10 },
  { key: "linkedinprofile", field: "linkedinUrl", priority: 9 },
  { key: "linkedinprofileurl", field: "linkedinUrl", priority: 9 },
];

/**
 * Map a trimmed header name to a canonical field, or null if unknown.
 */
function mapHeader(header: string): FieldAlias | null {
  const key = canonicalHeaderKey(header);
  let best: FieldAlias | null = null;
  for (const alias of FIELD_ALIASES) {
    if (alias.key === key && (!best || alias.priority > best.priority)) {
      best = alias;
    }
  }
  return best;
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
  let email = trim(value);
  if (email === null) {
    return { email: null, emailNormalized: null, emailValid: false };
  }

  // Remove surrounding angle brackets, e.g. "<jane@acme.com>".
  email = email.replace(/^<+/, "").replace(/>+$/, "").trim();
  if (!email) {
    return { email: null, emailNormalized: null, emailValid: false };
  }

  const emailNormalized = email.toLowerCase();
  const emailValid = EMAIL_REGEX.test(emailNormalized);
  return { email, emailNormalized, emailValid };
}

function normalizeWebsite(value: string | null): string | null {
  const trimmed = trim(value);
  if (trimmed === null) return null;

  let url = trimmed;
  url = url.replace(/^https?:\/\//i, "");
  url = url.replace(/^[^@\s]+@/, "");
  let hostEnd = url.length;
  const slash = url.indexOf("/");
  const query = url.indexOf("?");
  const fragment = url.indexOf("#");
  if (slash !== -1) hostEnd = Math.min(hostEnd, slash);
  if (query !== -1) hostEnd = Math.min(hostEnd, query);
  if (fragment !== -1) hostEnd = Math.min(hostEnd, fragment);
  const host = url.slice(0, hostEnd);
  if (!host) return null;

  const hostname = host.split(":")[0];
  const withoutWww = hostname.replace(/^www\./i, "");
  if (!withoutWww || withoutWww.includes(" ")) return null;
  if (!withoutWww.includes(".")) return null;
  if (!/^[a-z0-9.-]+$/i.test(withoutWww)) return null;
  if (withoutWww.startsWith(".") || withoutWww.endsWith(".")) return null;
  if (withoutWww.includes("..")) return null;

  return withoutWww.toLowerCase();
}

function parseExactEmployeeCount(value: string | null): number | null {
  const trimmed = trim(value);
  if (trimmed === null) return null;
  if (/^\d+$/.test(trimmed)) {
    const parsed = Number.parseInt(trimmed, 10);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
  }
  return null;
}

function parseEmployeeCountRange(value: string | null): string | null {
  const trimmed = trim(value);
  if (trimmed === null) return null;

  const rangeMatch = trimmed.match(/^(\d+)\s*[-–—]\s*(\d+)$/);
  if (rangeMatch) return `${rangeMatch[1]}-${rangeMatch[2]}`;

  const plusMatch = trimmed.match(/^(\d+)\s*\+$/);
  if (plusMatch) return `${plusMatch[1]}+`;

  const plusWordMatch = trimmed.match(/^(\d+)\s+plus$/i);
  if (plusWordMatch) return `${plusWordMatch[1]}+`;

  return null;
}

/* ------------------------------------------------------------------ */
/* Name splitting                                                     */
/* ------------------------------------------------------------------ */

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

/**
 * Canonical title key used to deduplicate identical titles for AI scoring.
 * Lowercases, collapses whitespace, and removes punctuation that does not
 * change the meaning of a job title.
 */
export function normalizeTitleKey(title: string | null): string | null {
  if (!title) return null;
  const normalized = title
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}+#&/.\s-]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
  return normalized || null;
}

/* ------------------------------------------------------------------ */
/* Main normalization                                                 */
/* ------------------------------------------------------------------ */

export function normalizeLeads(
  rows: CsvRow[],
  headers: string[],
  rowNumbers: number[],
): NormalizeResult {
  const leads: NormalizedLead[] = [];

  const normalized: NormalizedRow[] = rows.map((row, index) => {
    const rowNumber = rowNumbers[index] ?? index + 2;
    const fields = mapRowToFields(row, headers);
    const { email, emailNormalized, emailValid } = normalizeEmail(fields.email);

    // Employee count: exact and range are independent columns in the sample.
    const exactFromExact = parseExactEmployeeCount(fields.employeeCountExact);
    const rangeFromRange = parseEmployeeCountRange(fields.employeeCountRange);
    const exactFromGeneric = parseExactEmployeeCount(fields.employeeCountGeneric);
    const rangeFromGeneric = parseEmployeeCountRange(fields.employeeCountGeneric);

    const employeeCount = exactFromExact ?? exactFromGeneric;
    const employeeCountRange = rangeFromRange ?? rangeFromGeneric;

    const personCountry = collapseWhitespace(fields.personCountry);
    const personState = collapseWhitespace(fields.personState);
    const personCity = collapseWhitespace(fields.personCity);
    const companyCountry =
      collapseWhitespace(fields.companyCountry) ?? personCountry;
    const companyState =
      collapseWhitespace(fields.companyState) ?? personState;
    const companyCity = collapseWhitespace(fields.companyCity) ?? personCity;

    const company =
      collapseWhitespace(fields.company) ??
      collapseWhitespace(fields.companyNameForEmails);

    const lead: NormalizedLead = {
      rowNumber,
      email,
      emailNormalized,
      emailValid,
      firstName: fields.firstName,
      lastName: fields.lastName,
      fullName: fields.fullName,
      cleanedFirstName: null,
      cleanedLastName: null,
      cleanedFullName: null,
      title: fields.title,
      seniority: collapseWhitespace(fields.seniority),
      department: collapseWhitespace(fields.department),
      company,
      companyNameForEmails: collapseWhitespace(fields.companyNameForEmails),
      cleanedCompanyName: null,
      website: fields.website,
      companyDomain: fields.website ? normalizeWebsite(fields.website) : null,
      industry: collapseWhitespace(fields.industry),
      industryTags: collapseWhitespace(fields.industryTags),
      productsServices: collapseWhitespace(fields.productsServices),
      companyDescription: collapseWhitespace(fields.companyDescription),
      companySeoDescription: collapseWhitespace(fields.companySeoDescription),
      personCountry,
      personState,
      personCity,
      companyCountry,
      companyState,
      companyCity,
      country: personCountry ?? companyCountry,
      state: personState ?? companyState,
      city: personCity ?? companyCity,
      employeeCount,
      employeeCountRange,
      annualRevenue: collapseWhitespace(fields.annualRevenue),
      totalFunding: collapseWhitespace(fields.totalFunding),
      lastFundingType: collapseWhitespace(fields.lastFundingType),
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

    const cleanedPerson = cleanPersonName({
      fullName: lead.fullName,
      firstName: lead.firstName,
      lastName: lead.lastName,
    });
    if (cleanedPerson) {
      lead.cleanedFullName = cleanedPerson.fullName;
      lead.cleanedFirstName = cleanedPerson.firstName;
      lead.cleanedLastName = cleanedPerson.lastName;
    }

    lead.cleanedCompanyName = cleanCompanyName(lead.company);

    return { lead, rowNumber, email, emailNormalized, emailValid };
  });

  const firstOccurrence = new Map<string, number>();
  normalized.forEach(({ emailNormalized, emailValid }, index) => {
    if (emailValid && emailNormalized !== null) {
      if (!firstOccurrence.has(emailNormalized)) {
        firstOccurrence.set(emailNormalized, index);
      }
    }
  });

  let accepted = 0;
  let blankEmails = 0;
  let malformedEmails = 0;
  let duplicateEmails = 0;

  normalized.forEach(({ lead, rowNumber, email, emailNormalized, emailValid }, index) => {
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
  seniority: string | null;
  department: string | null;
  company: string | null;
  companyNameForEmails: string | null;
  website: string | null;
  industry: string | null;
  industryTags: string | null;
  productsServices: string | null;
  companyDescription: string | null;
  companySeoDescription: string | null;
  personCountry: string | null;
  personState: string | null;
  personCity: string | null;
  companyCountry: string | null;
  companyState: string | null;
  companyCity: string | null;
  location: string | null;
  employeeCountExact: string | null;
  employeeCountRange: string | null;
  employeeCountGeneric: string | null;
  annualRevenue: string | null;
  totalFunding: string | null;
  lastFundingType: string | null;
  linkedinUrl: string | null;
} {
  const values: Record<string, string | null> = {};
  const priorities: Record<string, number> = {};

  for (let i = 0; i < headers.length; i += 1) {
    const header = headers[i];
    const alias = mapHeader(header);
    if (!alias) continue;

    // Prefer the highest-priority alias, not the first column in the file.
    // This keeps "Company Name" ahead of "Organization" regardless of order.
    const existingPriority = priorities[alias.field];
    if (existingPriority !== undefined && existingPriority >= alias.priority) {
      continue;
    }

    values[alias.field] = row[header] ?? null;
    priorities[alias.field] = alias.priority;
  }

  const get = (field: string): string | null => values[field] ?? null;

  return {
    email: get("email"),
    firstName: get("firstName"),
    lastName: get("lastName"),
    fullName: get("fullName"),
    title: get("title"),
    seniority: get("seniority"),
    department: get("department"),
    company: get("company"),
    companyNameForEmails: get("companyNameForEmails"),
    website: get("website"),
    industry: get("industry"),
    industryTags: get("industryTags"),
    productsServices: get("productsServices"),
    companyDescription: get("companyDescription"),
    companySeoDescription: get("companySeoDescription"),
    personCountry: get("personCountry"),
    personState: get("personState"),
    personCity: get("personCity"),
    companyCountry: get("companyCountry"),
    companyState: get("companyState"),
    companyCity: get("companyCity"),
    location: get("location"),
    employeeCountExact: get("employeeCountExact"),
    employeeCountRange: get("employeeCountRange"),
    employeeCountGeneric: get("employeeCountGeneric"),
    annualRevenue: get("annualRevenue"),
    totalFunding: get("totalFunding"),
    lastFundingType: get("lastFundingType"),
    linkedinUrl: get("linkedinUrl"),
  };
}
