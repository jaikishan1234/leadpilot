/**
 * File rules shared by the browser and the server.
 *
 * This module must stay free of Node-only imports and `server-only` so the
 * upload form and the Node test runner can both import it. The server treats
 * every value here as an allowlist, never as proof about a file's contents.
 */

export const CAMPAIGN_FILE_KINDS = ["csv", "icp"] as const;

export type CampaignFileKind = (typeof CAMPAIGN_FILE_KINDS)[number];

export interface FileKindRule {
  /** Human label used in the UI and in event messages. */
  label: string;
  /** Short label used in compact UI. */
  shortLabel: string;
  /** Lower-case extensions, including the leading dot. */
  extensions: readonly string[];
  /**
   * Media types a browser may report. An empty type is tolerated because
   * content inspection, not the client-provided MIME type, is authoritative.
   */
  mimeTypes: readonly string[];
  /** Value for an `<input type="file" accept="...">`. */
  accept: string;
  /** Environment variable that controls this kind's size limit. */
  maxSizeEnv: "MAX_CSV_MB" | "MAX_PDF_MB";
}

export const FILE_KIND_RULES: Record<CampaignFileKind, FileKindRule> = {
  csv: {
    label: "Leads CSV",
    shortLabel: "CSV",
    extensions: [".csv"],
    mimeTypes: [
      "text/csv",
      "application/csv",
      "application/vnd.ms-excel",
      "text/plain",
      "application/octet-stream",
    ],
    accept: ".csv,text/csv,application/vnd.ms-excel,text/plain",
    maxSizeEnv: "MAX_CSV_MB",
  },
  icp: {
    label: "ICP PDF",
    shortLabel: "PDF",
    extensions: [".pdf"],
    mimeTypes: [
      "application/pdf",
      "application/x-pdf",
      "application/octet-stream",
    ],
    accept: ".pdf,application/pdf",
    maxSizeEnv: "MAX_PDF_MB",
  },
};

export function isCampaignFileKind(value: unknown): value is CampaignFileKind {
  return value === "csv" || value === "icp";
}

export function extensionOf(fileName: string): string {
  const match = /(\.[A-Za-z0-9]+)$/.exec(fileName.trim());
  return match ? match[1].toLowerCase() : "";
}

export function hasAllowedExtension(
  fileName: string,
  kind: CampaignFileKind,
): boolean {
  return FILE_KIND_RULES[kind].extensions.includes(extensionOf(fileName));
}

export function normalizeMimeType(mimeType: string): string {
  return mimeType.split(";")[0]?.trim().toLowerCase() ?? "";
}

/**
 * An empty or generic MIME type is allowed; the extension allowlist and the
 * bounded content inspection are the real checks.
 */
export function isAllowedMimeType(
  mimeType: string,
  kind: CampaignFileKind,
): boolean {
  const normalized = normalizeMimeType(mimeType);
  if (normalized === "" || normalized === "application/octet-stream") {
    return true;
  }
  return FILE_KIND_RULES[kind].mimeTypes.includes(normalized);
}

/**
 * Strip path separators, control characters, and characters that break
 * Content-Disposition headers. The original extension is preserved so the
 * server can validate it.
 */
export function sanitizeFileName(fileName: string): string {
  const trimmed = fileName.trim();
  const ext = extensionOf(trimmed);
  const stemRaw = ext ? trimmed.slice(0, trimmed.length - ext.length) : trimmed;

  const stem = stemRaw
    .replace(/[\u0000-\u001f\u007f]/g, "")
    .replace(/[\\/:*?"<>|]/g, "-")
    .replace(/\s+/g, " ")
    .replace(/^[.\s-]+|[.\s-]+$/g, "")
    .replace(/-+/g, "-")
    .slice(0, 100);

  return `${stem || "file"}${ext}`;
}

export function buildStoragePathname(
  campaignId: string,
  kind: CampaignFileKind,
  fileName: string,
): string {
  return `campaigns/${campaignId}/${kind}/${crypto.randomUUID()}-${sanitizeFileName(fileName)}`;
}

const UUID_PREFIX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}-/i;

/**
 * A pathname is valid only when it is exactly one file inside the campaign and
 * kind prefix. This blocks traversal, extra nesting, and cross-campaign writes.
 */
export function isPathnameForCampaign(
  pathname: string,
  campaignId: string,
  kind: CampaignFileKind,
): boolean {
  if (pathname !== pathname.trim()) return false;
  if (pathname.includes("\\") || pathname.includes("\u0000")) return false;

  const prefix = `campaigns/${campaignId}/${kind}/`;
  if (!pathname.startsWith(prefix)) return false;

  const rest = pathname.slice(prefix.length);
  if (!rest || rest.includes("/") || rest.includes("..")) return false;

  return UUID_PREFIX.test(rest);
}

export function fileNameFromPathname(pathname: string): string {
  const segment = pathname.split("/").pop() ?? "";
  return segment.replace(UUID_PREFIX, "") || segment;
}

export interface FileSelection {
  name: string;
  size: number;
  type: string;
}

export interface FileValidationResult {
  ok: boolean;
  error?: string;
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
  const units = ["B", "KB", "MB", "GB"] as const;
  const exponent = Math.min(
    Math.floor(Math.log(bytes) / Math.log(1024)),
    units.length - 1,
  );
  const value = bytes / 1024 ** exponent;
  const decimals =
    exponent === 0 || Number.isInteger(value) || value >= 10 ? 0 : 1;
  return `${value.toFixed(decimals)} ${units[exponent]}`;
}

/**
 * Browser-side validation. The server repeats every check and inspects the
 * stored bytes, so this is only a fast, friendly first pass.
 */
export function validateFileSelection(
  file: FileSelection,
  kind: CampaignFileKind,
  maxBytes: number,
): FileValidationResult {
  const rule = FILE_KIND_RULES[kind];

  if (!hasAllowedExtension(file.name, kind)) {
    return {
      ok: false,
      error: `Choose a ${rule.shortLabel} file (${rule.extensions.join(", ")}).`,
    };
  }

  if (file.size <= 0) {
    return { ok: false, error: "The selected file is empty." };
  }

  if (file.size > maxBytes) {
    return {
      ok: false,
      error: `File is too large. The limit is ${formatBytes(maxBytes)}.`,
    };
  }

  if (!isAllowedMimeType(file.type, kind)) {
    return {
      ok: false,
      error: `The file type “${file.type}” is not supported for a ${rule.shortLabel} file.`,
    };
  }

  return { ok: true };
}
