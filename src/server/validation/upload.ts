import "server-only";

import { z } from "zod";

import { AppError } from "../errors.ts";
import { fileKindSchema } from "./campaign.ts";

export const attachFileSchema = z.object({
  kind: fileKindSchema,
  pathname: z.string().trim().min(1).max(1_024),
});

export const clientUploadPayloadSchema = z.object({
  kind: fileKindSchema,
});

export const localUploadQuerySchema = z.object({
  kind: fileKindSchema,
});

export function parseClientUploadPayload(
  payload: string | null,
): z.infer<typeof clientUploadPayloadSchema> {
  if (!payload) {
    throw new AppError(
      "VALIDATION_ERROR",
      "The upload request is missing its file kind.",
    );
  }

  let json: unknown;
  try {
    json = JSON.parse(payload);
  } catch {
    throw new AppError(
      "VALIDATION_ERROR",
      "The upload request payload is not valid JSON.",
    );
  }

  const result = clientUploadPayloadSchema.safeParse(json);
  if (!result.success) {
    throw new AppError(
      "VALIDATION_ERROR",
      "The upload request payload is invalid.",
    );
  }

  return result.data;
}

export function decodeFileNameHeader(value: string | null): string {
  if (!value) {
    throw new AppError("VALIDATION_ERROR", "The upload is missing a file name.");
  }

  let decoded: string;
  try {
    decoded = decodeURIComponent(value);
  } catch {
    throw new AppError("VALIDATION_ERROR", "The file name is not valid.");
  }

  if (!decoded.trim()) {
    throw new AppError("VALIDATION_ERROR", "The upload is missing a file name.");
  }

  return decoded;
}
