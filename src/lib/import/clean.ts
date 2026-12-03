/**
 * Deterministic name and company cleaning for CSV imports.
 *
 * Pure and dependency-free so the exact assignment examples can be unit
 * tested. Cleaning never blanks a value that had content: callers fall back to
 * the original when a cleaner returns an empty string.
 */

const NAME_PREFIXES = [
  "professor",
  "prof",
  "dr",
  "mr",
  "mrs",
  "ms",
  "miss",
  "sir",
];

const LEGAL_SUFFIXES = [
  "incorporated",
  "corporation",
  "limited",
  "company",
  "pty ltd",
  "pte ltd",
  "co ltd",
  "gmbh",
  "sarl",
  "sas",
  "llp",
  "llc",
  "ltd",
  "inc",
  "corp",
  "co",
  "b.v.",
  "b.v",
  "s.a.",
  "s.a",
  "ag",
  "oy",
  "ab",
];

function normalizeUnicode(value: string): string {
  return value.normalize("NFC");
}

function collapseWhitespace(value: string): string {
  return value.replace(/\s+/g, " ").trim();
}

/** Remove emoji, pictographs, and control characters while keeping letters. */
function stripSymbols(value: string): { text: string; removed: boolean } {
  let removed = false;
  const text = value.replace(
    /[^\p{L}\p{M}\p{N}\s'’.\-&/]/gu,
    (match) => {
      // Keep common punctuation that carries meaning in names.
      if (/[.'’\-&/]/.test(match)) return match;
      removed = true;
      return " ";
    },
  );
  return { text, removed };
}

export interface CleanedPersonName {
  fullName: string;
  firstName: string;
  lastName: string | null;
}

/**
 * Clean a person name using the approved rules:
 * - prefer the full name, fall back to first + last
 * - remove leading honorifics
 * - remove symbols/emoji
 * - if a prefix or symbol was removed and more than one word remains, keep the
 *   first word only
 */
export function cleanPersonName(input: {
  fullName?: string | null;
  firstName?: string | null;
  lastName?: string | null;
}): CleanedPersonName | null {
  const fallback = [input.firstName, input.lastName].filter(Boolean).join(" ");
  const raw = (input.fullName ?? "").trim() || fallback.trim();
  if (!raw) return null;

  let value = normalizeUnicode(raw);

  // Remove a leading honorific (with optional period), case-insensitive.
  let removedSomething = false;
  const prefixPattern = new RegExp(
    `^\\s*(${NAME_PREFIXES.join("|")})\\.?\\s+`,
    "i",
  );
  if (prefixPattern.test(value)) {
    value = value.replace(prefixPattern, "");
    removedSomething = true;
  }

  const stripped = stripSymbols(value);
  value = stripped.text;
  if (stripped.removed) removedSomething = true;

  value = collapseWhitespace(value).replace(/^[.\-'\s]+|[.\-'\s]+$/g, "");

  if (!value) return null;

  let tokens = value.split(" ").filter(Boolean);
  if (removedSomething && tokens.length > 1) {
    tokens = [tokens[0]];
  }

  const fullName = tokens.join(" ");
  return {
    fullName,
    firstName: tokens[0] ?? "",
    lastName: tokens.length > 1 ? tokens.slice(1).join(" ") : null,
  };
}

function stripParenthetical(name: string): string {
  const parenthetical = name.match(/^(.*?)\s*\(([^)]*)\)\s*$/);
  if (!parenthetical) return name;

  const outer = parenthetical[1].trim();
  const inner = parenthetical[2].trim();

  if (/^now\s+/i.test(inner)) {
    return inner.replace(/^now\s+/i, "").trim();
  }

  const outerWithoutLegal = outer
    .replace(/[,\s]+/g, " ")
    .replace(/\b(inc|llc|ltd|limited|corp|corporation|co|company)\.?$/i, "")
    .trim();
  const outerLetters = outerWithoutLegal.replace(/[^A-Za-z0-9]/g, "");

  // Short outer acronym + longer full name inside parentheses -> use inner.
  if (
    outerLetters.length >= 2 &&
    outerLetters.length <= 6 &&
    outerLetters === outerLetters.toUpperCase() &&
    inner.length > outerLetters.length
  ) {
    return inner;
  }

  // Otherwise drop the parenthetical alias.
  return outer;
}

function stripMarketingSuffixes(name: string): string {
  let value = name;

  // Always split on strong separators and keep the leading part.
  value = value.split(/\s+[|–—]\s+/)[0] ?? value;

  // Remove a comma clause that is clearly a provenance note.
  value = value.replace(/,\s*from\s+.+$/i, "");

  // Only remove a hyphen suffix when it is a known headline pattern.
  value = value.replace(
    /\s+-\s+(powered by\b.*|formerly\b.*|a\b.*\bcompany|part of\b.*)$/i,
    "",
  );

  return value;
}

function stripLegalSuffixes(name: string): string {
  let value = name.trim();
  let changed = true;

  while (changed) {
    changed = false;
    const pattern = new RegExp(
      `[,\\s.]+(${LEGAL_SUFFIXES.map((suffix) => suffix.replace(/\./g, "\\.")).join("|")})\\.?\\s*$`,
      "i",
    );
    const next = value.replace(pattern, "").trim();
    if (next !== value) {
      value = next;
      changed = true;
    }
  }

  return value;
}

/**
 * Clean a company name using the approved rules:
 * - remove symbols/trademarks and collapse whitespace
 * - resolve parenthetical aliases
 * - drop marketing headlines
 * - strip legal suffixes repeatedly
 */
export function cleanCompanyName(input: string | null | undefined): string | null {
  if (!input) return null;

  let value = normalizeUnicode(input);
  value = value.replace(/[®™©]/g, " ");
  value = collapseWhitespace(value);

  // Resolve aliases and drop marketing clauses while the structural
  // separators (`(`, `)`, `|`, `–`, `—`, commas) still exist. Symbol
  // stripping turns those into spaces, so doing it first would hide them.
  value = stripParenthetical(value);
  value = stripMarketingSuffixes(value);

  value = collapseWhitespace(stripSymbols(value).text);
  if (!value) return null;

  value = stripLegalSuffixes(value);
  value = collapseWhitespace(value).replace(/^[,.\-\s]+|[,.\-\s]+$/g, "");

  return value || null;
}

/** Derive first/last names from a cleaned full name. */
export function splitCleanedName(fullName: string): {
  firstName: string;
  lastName: string | null;
} {
  const tokens = collapseWhitespace(fullName).split(" ").filter(Boolean);
  return {
    firstName: tokens[0] ?? "",
    lastName: tokens.length > 1 ? tokens.slice(1).join(" ") : null,
  };
}
