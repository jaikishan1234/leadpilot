/**
 * Domain helpers used by import keys and the post-fit domain check.
 *
 * Pure and dependency-free so the rules can be unit-tested directly with the
 * Node test runner.
 */

/** Registrable suffixes with more than one label. Not an exhaustive PSL. */
const MULTI_LABEL_SUFFIXES = new Set([
  "co.uk",
  "org.uk",
  "ac.uk",
  "gov.uk",
  "com.au",
  "net.au",
  "org.au",
  "co.nz",
  "co.jp",
  "co.kr",
  "co.in",
  "com.br",
  "com.mx",
  "com.sg",
  "com.hk",
  "com.tw",
  "co.za",
  "com.tr",
  "com.ar",
  "com.co",
  "com.pl",
  "co.il",
]);

/** Public mailbox providers that should not qualify as company domains. */
export const PERSONAL_EMAIL_DOMAINS = new Set([
  "gmail.com",
  "googlemail.com",
  "yahoo.com",
  "ymail.com",
  "hotmail.com",
  "outlook.com",
  "live.com",
  "msn.com",
  "icloud.com",
  "me.com",
  "aol.com",
  "protonmail.com",
  "proton.me",
]);

/** Link aggregators/social profiles that are not a company's own domain. */
const AGGREGATOR_DOMAINS = new Set([
  "linkedin.com",
  "facebook.com",
  "twitter.com",
  "x.com",
  "instagram.com",
  "crunchbase.com",
  "glassdoor.com",
  "indeed.com",
  "yelp.com",
  "angel.co",
  "wellfound.com",
  "github.com",
  "medium.com",
]);

export function normalizeHostname(value: string | null | undefined): string | null {
  if (!value) return null;

  let host = value.trim();
  if (!host) return null;

  host = host.replace(/^[a-z][a-z0-9+.-]*:\/\//i, "");
  host = host.replace(/^[^@\s]+@/, "");
  host = host.split(/[/?#]/, 1)[0] ?? "";
  host = host.split(":")[0] ?? "";
  host = host.replace(/^www\./i, "").toLowerCase();
  host = host.replace(/\.+$/, "");

  if (!host || host.includes(" ") || !host.includes(".")) return null;
  if (!/^[a-z0-9.-]+$/.test(host)) return null;
  if (host.startsWith(".") || host.includes("..")) return null;

  return host;
}

/**
 * Return the registrable domain (eTLD+1). Handles the common multi-label
 * suffixes used by the sample data; otherwise assumes the last two labels.
 */
export function registrableDomain(value: string | null | undefined): string | null {
  const host = normalizeHostname(value);
  if (!host) return null;

  const labels = host.split(".");
  if (labels.length <= 2) return host;

  const lastTwo = labels.slice(-2).join(".");
  if (MULTI_LABEL_SUFFIXES.has(lastTwo)) {
    return labels.slice(-3).join(".");
  }

  return lastTwo;
}

/** The left-most label of the registrable domain (`acme` in `acme.com`). */
export function registrableLabel(value: string | null | undefined): string | null {
  const domain = registrableDomain(value);
  if (!domain) return null;
  return domain.split(".")[0] ?? null;
}

export function emailDomain(email: string | null | undefined): string | null {
  if (!email) return null;
  const at = email.lastIndexOf("@");
  if (at === -1) return null;
  return normalizeHostname(email.slice(at + 1));
}

export function isPersonalEmailDomain(domain: string | null | undefined): boolean {
  const normalized = registrableDomain(domain);
  return normalized ? PERSONAL_EMAIL_DOMAINS.has(normalized) : false;
}

export function isAggregatorDomain(domain: string | null | undefined): boolean {
  const normalized = registrableDomain(domain);
  return normalized ? AGGREGATOR_DOMAINS.has(normalized) : false;
}

export type DomainMatchReason =
  | "personal_email"
  | "exact_domain"
  | "tld_variant"
  | "subdomain"
  | "common_prefix"
  | "similar_label"
  | "acronym"
  | "name_token"
  | "unverifiable"
  | "mismatch";

export interface DomainMatchResult {
  keep: boolean;
  reason: DomainMatchReason;
  score: number;
  /** Human-readable audit detail, safe to display. */
  detail: string;
}

function normalizeLabel(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]/g, "");
}

function levenshtein(a: string, b: string): number {
  if (a === b) return 0;
  if (a.length === 0) return b.length;
  if (b.length === 0) return a.length;

  let previous = Array.from({ length: b.length + 1 }, (_, i) => i);

  for (let i = 1; i <= a.length; i += 1) {
    const current = [i];
    for (let j = 1; j <= b.length; j += 1) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      current[j] = Math.min(
        current[j - 1] + 1,
        previous[j] + 1,
        previous[j - 1] + cost,
      );
    }
    previous = current;
  }

  return previous[b.length];
}

function similarity(a: string, b: string): number {
  const max = Math.max(a.length, b.length);
  if (max === 0) return 0;
  return 1 - levenshtein(a, b) / max;
}

function longestCommonPrefix(a: string, b: string): number {
  const max = Math.min(a.length, b.length);
  let index = 0;
  while (index < max && a[index] === b[index]) index += 1;
  return index;
}

function acronymOf(companyName: string | null): string {
  if (!companyName) return "";
  const tokens = companyName
    .split(/[^A-Za-z0-9]+/)
    .filter(Boolean)
    .filter((token) => !/^(inc|llc|ltd|limited|corp|corporation|co|company)$/i.test(token));
  return normalizeLabel(tokens.map((token) => token[0] ?? "").join(""));
}

/**
 * Decide whether a lead's email domain plausibly belongs to its company.
 *
 * The order matches the approved post-fit policy: personal-provider exception,
 * exact/registrable matches, relationship heuristics, then a clear mismatch.
 */
export function matchEmailToCompany(input: {
  email: string | null;
  companyDomain: string | null;
  companyWebsite?: string | null;
  companyName?: string | null;
}): DomainMatchResult {
  const mailDomain = emailDomain(input.email);
  if (!mailDomain) {
    return {
      keep: false,
      reason: "unverifiable",
      score: 0,
      detail: "The lead email has no usable domain.",
    };
  }

  const websiteDomain =
    registrableDomain(input.companyDomain) ??
    registrableDomain(input.companyWebsite);

  const isAggregator = isAggregatorDomain(websiteDomain);
  const companyDomain = isAggregator ? null : websiteDomain;

  // Personal provider check first, with the company-domain exception.
  if (isPersonalEmailDomain(mailDomain)) {
    if (companyDomain && registrableDomain(companyDomain) === registrableDomain(mailDomain)) {
      return {
        keep: true,
        reason: "exact_domain",
        score: 1,
        detail: `The company itself uses ${registrableDomain(mailDomain)}.`,
      };
    }
    return {
      keep: false,
      reason: "personal_email",
      score: 0,
      detail: `${mailDomain} is a public mailbox provider.`,
    };
  }

  if (!companyDomain) {
    // No usable company domain: fall back to the company name relationship.
    const nameMatch = matchNameToEmailLabel(input.companyName, mailDomain);
    if (nameMatch) return nameMatch;

    return {
      keep: false,
      reason: "unverifiable",
      score: 0,
      detail: isAggregator
        ? "The company website is a social/aggregator profile, and the email domain does not match the company name."
        : "The company website is missing or unverifiable, and the email domain does not match the company name.",
    };
  }

  const companyHost = normalizeHostname(input.companyDomain) ?? companyDomain;
  const mailHost = normalizeHostname(mailDomain) ?? mailDomain;

  if (companyHost === mailHost || companyDomain === mailDomain) {
    return {
      keep: true,
      reason: "exact_domain",
      score: 1,
      detail: `Email domain ${mailDomain} exactly matches the company domain.`,
    };
  }

  const companyLabel = normalizeLabel(registrableLabel(companyDomain) ?? "");
  const mailLabel = normalizeLabel(registrableLabel(mailDomain) ?? "");

  if (companyLabel && companyLabel === mailLabel) {
    return {
      keep: true,
      reason: "tld_variant",
      score: 0.95,
      detail: `The registrable labels match (${companyLabel}); only the TLD differs.`,
    };
  }

  if (companyHost.endsWith(`.${mailHost}`) || mailHost.endsWith(`.${companyHost}`)) {
    return {
      keep: true,
      reason: "subdomain",
      score: 0.9,
      detail: "One host is a subdomain of the other.",
    };
  }

  const commonPrefix = longestCommonPrefix(companyLabel, mailLabel);
  if (commonPrefix >= 5) {
    return {
      keep: true,
      reason: "common_prefix",
      score: 0.85,
      detail: `The labels share a ${commonPrefix}-character prefix (${companyLabel} / ${mailLabel}).`,
    };
  }

  const labelSimilarity = similarity(companyLabel, mailLabel);
  if (labelSimilarity >= 0.8) {
    return {
      keep: true,
      reason: "similar_label",
      score: Math.round(labelSimilarity * 100) / 100,
      detail: `The labels are ${Math.round(labelSimilarity * 100)}% similar.`,
    };
  }

  const nameMatch = matchNameToEmailLabel(input.companyName, mailDomain);
  if (nameMatch) return nameMatch;

  return {
    keep: false,
    reason: "mismatch",
    score: 0,
    detail: `Email domain ${mailDomain} does not match company domain ${companyDomain}.`,
  };
}

function matchNameToEmailLabel(
  companyName: string | null | undefined,
  mailDomain: string,
): DomainMatchResult | null {
  const mailLabel = normalizeLabel(registrableLabel(mailDomain) ?? "");
  if (!mailLabel) return null;

  // A single-token (or concatenated) company name that exactly equals the
  // email label is strong evidence even when the name token is short, e.g.
  // an aggregator website with `Acme` and `jane@acme.com`.
  const normalizedName = normalizeLabel(companyName ?? "");
  if (normalizedName.length >= 3 && normalizedName === mailLabel) {
    return {
      keep: true,
      reason: "name_token",
      score: 0.8,
      detail: `The email label ${mailLabel} exactly matches the company name.`,
    };
  }

  const acronym = acronymOf(companyName ?? null);
  if (acronym.length >= 2 && (mailLabel.startsWith(acronym) || acronym.startsWith(mailLabel))) {
    return {
      keep: true,
      reason: "acronym",
      score: 0.82,
      detail: `The email label ${mailLabel} matches the company acronym ${acronym}.`,
    };
  }

  const tokens = (companyName ?? "")
    .split(/[^A-Za-z0-9]+/)
    .map(normalizeLabel)
    .filter((token) => token.length >= 5);

  for (const token of tokens) {
    if (mailLabel.includes(token) || token.includes(mailLabel)) {
      return {
        keep: true,
        reason: "name_token",
        score: 0.75,
        detail: `The email label ${mailLabel} contains the company-name token "${token}".`,
      };
    }
  }

  return null;
}
