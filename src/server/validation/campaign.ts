import "server-only";

import { z } from "zod";

import {
  FILE_KIND_RULES,
  formatBytes,
  hasAllowedExtension,
  isAllowedMimeType,
  isPathnameForCampaign,
  type CampaignFileKind,
} from "../../lib/file-rules.ts";
import { getEnv } from "../../lib/env.ts";

import { AppError } from "../errors.ts";

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const campaignIdSchema = z
  .string()
  .regex(UUID_PATTERN, "Invalid campaign id.");

export const fileKindSchema = z.enum(["csv", "icp"]);

export const campaignNameSchema = z
  .string()
  .trim()
  .min(1, "Enter a campaign name.")
  .max(120, "Campaign name must be 120 characters or fewer.")
  .refine(
    (value) => !/[\u0000-\u001f\u007f]/.test(value),
    "Campaign name contains unsupported characters.",
  );

export const createCampaignSchema = z.object({
  name: campaignNameSchema,
});

export function parseCampaignId(value: unknown): string {
  const result = campaignIdSchema.safeParse(value);
  if (!result.success) {
    throw new AppError("VALIDATION_ERROR", "Invalid campaign id.");
  }
  return result.data;
}

export function parseFileKind(value: unknown): CampaignFileKind {
  const result = fileKindSchema.safeParse(value);
  if (!result.success) {
    throw new AppError("VALIDATION_ERROR", "Choose a CSV or ICP PDF file.");
  }
  return result.data;
}

export function getMaxFileBytes(kind: CampaignFileKind): number {
  const env = getEnv();
  const megabytes = kind === "csv" ? env.MAX_CSV_MB : env.MAX_PDF_MB;
  return megabytes * 1024 * 1024;
}

export function assertFileSize(
  sizeBytes: number,
  kind: CampaignFileKind,
): void {
  if (!Number.isFinite(sizeBytes) || sizeBytes <= 0) {
    throw new AppError(
      "VALIDATION_ERROR",
      "The uploaded file is empty or has no readable size.",
    );
  }

  const maxBytes = getMaxFileBytes(kind);
  if (sizeBytes > maxBytes) {
    throw new AppError(
      "FILE_TOO_LARGE",
      `The ${FILE_KIND_RULES[kind].shortLabel} file is too large. The limit is ${formatBytes(maxBytes)}.`,
      { maxBytes },
    );
  }
}

export function assertFileExtension(
  fileName: string,
  kind: CampaignFileKind,
): void {
  if (!hasAllowedExtension(fileName, kind)) {
    throw new AppError(
      "UNSUPPORTED_FILE_TYPE",
      `Choose a ${FILE_KIND_RULES[kind].shortLabel} file (${FILE_KIND_RULES[kind].extensions.join(", ")}).`,
    );
  }
}

export function assertMimeType(
  mimeType: string,
  kind: CampaignFileKind,
): void {
  if (!isAllowedMimeType(mimeType, kind)) {
    throw new AppError(
      "UNSUPPORTED_FILE_TYPE",
      `The uploaded file type is not supported for a ${FILE_KIND_RULES[kind].shortLabel} file.`,
    );
  }
}

export function assertPathnameForCampaign(
  pathname: string,
  campaignId: string,
  kind: CampaignFileKind,
): void {
  if (!isPathnameForCampaign(pathname, campaignId, kind)) {
    throw new AppError(
      "VALIDATION_ERROR",
      "The uploaded file is not stored under this campaign.",
    );
  }
}

export function allowedContentTypesFor(
  kind: CampaignFileKind,
): readonly string[] {
  return FILE_KIND_RULES[kind].mimeTypes;
}
