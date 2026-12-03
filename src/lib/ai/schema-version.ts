/**
 * Shared AI response schema version.
 *
 * Changes to the AI response schema (for example, adding or removing fields
 * from the classification shape) must bump this version. It participates in
 * the prompt/cache hash so that results produced under an older schema are
 * never reused after a schema change.
 *
 * Kept in a `lib` module (no `server-only` imports) so both client-safe code
 * and server code can reference it without touching the database layer.
 */
export const AI_SCHEMA_VERSION = "v1";
