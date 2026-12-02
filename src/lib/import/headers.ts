/**
 * Header helpers shared by the CSV parser and the lead normalizer.
 *
 * Kept dependency-free and pure so both modules and the Node test runner can
 * import it without pulling in `csv-parse` or database code.
 */

const UNSAFE_OBJECT_KEYS = new Set(["__proto__", "constructor", "prototype"]);

/**
 * Reduce a header to a comparison key. This makes matching insensitive to
 * case, surrounding whitespace, spaces, underscores, hyphens, periods, and
 * accents (`First_Name` and `first name` both become `firstname`).
 *
 * Non-Latin headers that cannot be reduced fall back to their trimmed,
 * lower-cased form so duplicate detection still works.
 */
export function canonicalHeaderKey(header: string): string {
  const key = header
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "");

  return key || header.trim().toLowerCase();
}

/**
 * Keys that can interact with object prototypes if assigned normally.
 * The parser never assigns them normally; this predicate documents the set
 * and is useful in tests.
 */
export function isUnsafeObjectKey(key: string): boolean {
  return UNSAFE_OBJECT_KEYS.has(key);
}
