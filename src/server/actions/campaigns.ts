"use server";

import { revalidatePath } from "next/cache";

import { isDatabaseConfigured } from "@/lib/env";
import type { CampaignFileKind } from "@/lib/file-rules";

import {
  createCampaignRecord,
  deleteCampaignRecord,
} from "../db/queries/campaigns";
import { deleteCampaignFile } from "../db/queries/files";
import { requireSession } from "../auth/session";
import {
  actionFailure,
  AppError,
  type ActionResult,
} from "../errors";
import { rateLimitServerAction } from "../security/rate-limit";
import { deleteStoredFiles } from "../storage/files";
import {
  campaignIdSchema,
  campaignNameSchema,
  fileKindSchema,
} from "../validation/campaign";

function assertDatabaseConfigured(): void {
  if (!isDatabaseConfigured()) {
    throw new AppError(
      "DATABASE_NOT_CONFIGURED",
      "The database is not configured. Add DATABASE_URL and run migrations.",
    );
  }
}

export async function createCampaignAction(input: {
  name: string;
}): Promise<ActionResult<{ campaignId: string }>> {
  try {
    await requireSession();
    assertDatabaseConfigured();
    await rateLimitServerAction("campaign:create", 30, 10 * 60 * 1_000);

    const parsed = campaignNameSchema.safeParse(input?.name);
    if (!parsed.success) {
      throw new AppError(
        "VALIDATION_ERROR",
        parsed.error.issues[0]?.message ?? "Enter a campaign name.",
      );
    }

    const campaign = await createCampaignRecord(parsed.data);
    revalidatePath("/campaigns");

    return { ok: true, data: { campaignId: campaign.id } };
  } catch (error) {
    return actionFailure(error);
  }
}

export async function deleteCampaignAction(
  campaignId: string,
): Promise<ActionResult<{ id: string }>> {
  try {
    await requireSession();
    assertDatabaseConfigured();
    await rateLimitServerAction("campaign:delete", 60, 10 * 60 * 1_000);

    const parsed = campaignIdSchema.safeParse(campaignId);
    if (!parsed.success) {
      throw new AppError("VALIDATION_ERROR", "Invalid campaign id.");
    }

    const deleted = await deleteCampaignRecord(parsed.data);
    if (!deleted) {
      throw new AppError("CAMPAIGN_NOT_FOUND", "Campaign not found.");
    }

    // The database is the source of truth; storage cleanup is best-effort.
    await deleteStoredFiles(deleted.pathnames);

    revalidatePath("/campaigns");
    revalidatePath(`/campaigns/${parsed.data}`);

    return { ok: true, data: { id: parsed.data } };
  } catch (error) {
    return actionFailure(error);
  }
}

export async function removeCampaignFileAction(
  campaignId: string,
  kind: CampaignFileKind,
): Promise<ActionResult<{ kind: CampaignFileKind }>> {
  try {
    await requireSession();
    assertDatabaseConfigured();
    await rateLimitServerAction("campaign:remove-file", 60, 10 * 60 * 1_000);

    const parsedId = campaignIdSchema.safeParse(campaignId);
    if (!parsedId.success) {
      throw new AppError("VALIDATION_ERROR", "Invalid campaign id.");
    }

    const parsedKind = fileKindSchema.safeParse(kind);
    if (!parsedKind.success) {
      throw new AppError("VALIDATION_ERROR", "Invalid file kind.");
    }

    const deleted = await deleteCampaignFile(parsedId.data, parsedKind.data);
    if (!deleted) {
      throw new AppError("FILE_NOT_FOUND", "That file is no longer attached.");
    }

    await deleteStoredFiles([deleted.pathname]);

    revalidatePath(`/campaigns/${parsedId.data}`);
    revalidatePath(`/campaigns/${parsedId.data}/files`);

    return { ok: true, data: { kind: parsedKind.data } };
  } catch (error) {
    return actionFailure(error);
  }
}
