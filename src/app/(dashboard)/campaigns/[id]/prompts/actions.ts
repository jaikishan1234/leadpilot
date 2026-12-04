"use server";

import { revalidatePath } from "next/cache";

import { isDatabaseConfigured } from "@/lib/env";

import {
  extractIcpForCampaign,
  regeneratePromptsForCampaign,
  savePromptsForCampaign,
} from "@/server/icp/service";
import { requireSession } from "@/server/auth/session";
import {
  actionFailure,
  AppError,
  type ActionResult,
} from "@/server/errors";
import { rateLimitServerAction } from "@/server/security/rate-limit";
import { campaignIdSchema } from "@/server/validation/campaign";

function assertDatabaseConfigured(): void {
  if (!isDatabaseConfigured()) {
    throw new AppError(
      "DATABASE_NOT_CONFIGURED",
      "The database is not configured. Add DATABASE_URL and run migrations.",
    );
  }
}

function assertCampaignId(campaignId: string): string {
  const parsed = campaignIdSchema.safeParse(campaignId);
  if (!parsed.success) {
    throw new AppError("VALIDATION_ERROR", "Invalid campaign id.");
  }
  return parsed.data;
}

function revalidateCampaign(campaignId: string): void {
  revalidatePath("/campaigns");
  revalidatePath(`/campaigns/${campaignId}`);
  revalidatePath(`/campaigns/${campaignId}/prompts`);
  revalidatePath(`/campaigns/${campaignId}/files`);
  revalidatePath(`/campaigns/${campaignId}/leads`);
}

export async function extractIcpAction(
  campaignId: string,
): Promise<
  ActionResult<{
    warnings: string[];
    usedLlmFallback: boolean;
    promptsGenerated: boolean;
  }>
> {
  try {
    await requireSession();
    assertDatabaseConfigured();
    const id = assertCampaignId(campaignId);
    await rateLimitServerAction("icp:extract", 12, 10 * 60 * 1_000);

    const result = await extractIcpForCampaign(id);
    revalidateCampaign(id);

    return {
      ok: true,
      data: {
        warnings: result.warnings,
        usedLlmFallback: result.usedLlmFallback,
        promptsGenerated: result.promptsGenerated,
      },
    };
  } catch (error) {
    return actionFailure(error);
  }
}

export async function savePromptsAction(input: {
  campaignId: string;
  companyPrompt: string;
  titlePrompt: string;
}): Promise<ActionResult<{ promptVersion: number }>> {
  try {
    await requireSession();
    assertDatabaseConfigured();
    const id = assertCampaignId(input.campaignId);
    await rateLimitServerAction("prompts:save", 60, 10 * 60 * 1_000);

    const campaign = await savePromptsForCampaign({
      campaignId: id,
      companyPrompt: input.companyPrompt,
      titlePrompt: input.titlePrompt,
    });
    revalidateCampaign(id);

    return { ok: true, data: { promptVersion: campaign.promptVersion } };
  } catch (error) {
    return actionFailure(error);
  }
}

export async function resetPromptsAction(
  campaignId: string,
): Promise<ActionResult<{ promptVersion: number }>> {
  try {
    await requireSession();
    assertDatabaseConfigured();
    const id = assertCampaignId(campaignId);
    await rateLimitServerAction("prompts:reset", 30, 10 * 60 * 1_000);

    const campaign = await regeneratePromptsForCampaign(id);
    revalidateCampaign(id);

    return { ok: true, data: { promptVersion: campaign.promptVersion } };
  } catch (error) {
    return actionFailure(error);
  }
}
