import "server-only";

import { and, asc, eq } from "drizzle-orm";

import { FILE_KIND_RULES, type CampaignFileKind } from "@/lib/file-rules";

import { acquireCampaignLockAndAssertNoActiveJob } from "./advisory-lock";
import { getDb } from "../client";
import {
  campaignFiles,
  campaigns,
  processingEvents,
  type Campaign,
  type CampaignFile,
} from "../schema";
import { getCampaignById } from "./campaigns";

export async function getCampaignFiles(
  campaignId: string,
): Promise<CampaignFile[]> {
  const db = getDb();

  return db
    .select()
    .from(campaignFiles)
    .where(eq(campaignFiles.campaignId, campaignId))
    .orderBy(asc(campaignFiles.kind));
}

export async function getCampaignFile(
  campaignId: string,
  kind: CampaignFileKind,
): Promise<CampaignFile | null> {
  const db = getDb();

  const [file] = await db
    .select()
    .from(campaignFiles)
    .where(
      and(
        eq(campaignFiles.campaignId, campaignId),
        eq(campaignFiles.kind, kind),
      ),
    )
    .limit(1);

  return file ?? null;
}

export async function getCampaignWithFiles(
  id: string,
): Promise<{ campaign: Campaign; files: CampaignFile[] } | null> {
  const campaign = await getCampaignById(id);
  if (!campaign) return null;

  const files = await getCampaignFiles(id);
  return { campaign, files };
}

export interface UpsertCampaignFileInput {
  campaignId: string;
  kind: CampaignFileKind;
  blobUrl: string;
  pathname: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
}

export interface UpsertCampaignFileResult {
  file: CampaignFile;
  previousPathname: string | null;
}

export async function upsertCampaignFile(
  input: UpsertCampaignFileInput,
): Promise<UpsertCampaignFileResult> {
  const db = getDb();
  const label = FILE_KIND_RULES[input.kind].label;

  return db.transaction(async (tx) => {
    // Acquire a transaction-scoped campaign advisory lock and assert no active
    // job exists before mutating files, so file replacement cannot race with
    // job startup.
    await acquireCampaignLockAndAssertNoActiveJob(tx, input.campaignId);

    const [existing] = await tx
      .select({ pathname: campaignFiles.pathname })
      .from(campaignFiles)
      .where(
        and(
          eq(campaignFiles.campaignId, input.campaignId),
          eq(campaignFiles.kind, input.kind),
        ),
      )
      .limit(1);

    const [file] = await tx
      .insert(campaignFiles)
      .values({
        campaignId: input.campaignId,
        kind: input.kind,
        blobUrl: input.blobUrl,
        pathname: input.pathname,
        fileName: input.fileName,
        mimeType: input.mimeType,
        sizeBytes: input.sizeBytes,
        // A replacement invalidates any CSV parsing metadata from an earlier
        // file. Phase 3 repopulates these columns.
        columns: null,
        rowCount: null,
      })
      .onConflictDoUpdate({
        target: [campaignFiles.campaignId, campaignFiles.kind],
        set: {
          blobUrl: input.blobUrl,
          pathname: input.pathname,
          fileName: input.fileName,
          mimeType: input.mimeType,
          sizeBytes: input.sizeBytes,
          columns: null,
          rowCount: null,
          createdAt: new Date(),
        },
      })
      .returning();

    await tx
      .update(campaigns)
      .set({ updatedAt: new Date() })
      .where(eq(campaigns.id, input.campaignId));

    await tx.insert(processingEvents).values({
      campaignId: input.campaignId,
      message: `${label} file ${existing ? "replaced" : "attached"}`,
      metadata: {
        kind: input.kind,
        fileName: input.fileName,
        sizeBytes: input.sizeBytes,
      },
    });

    return {
      file,
      previousPathname: existing?.pathname ?? null,
    };
  });
}

export async function deleteCampaignFile(
  campaignId: string,
  kind: CampaignFileKind,
): Promise<{ pathname: string } | null> {
  const db = getDb();
  const label = FILE_KIND_RULES[kind].label;

  return db.transaction(async (tx) => {
    // Acquire a transaction-scoped campaign advisory lock and assert no active
    // job exists before deleting a file, so file deletion cannot race with
    // job startup.
    await acquireCampaignLockAndAssertNoActiveJob(tx, campaignId);

    const [existing] = await tx
      .select({ pathname: campaignFiles.pathname })
      .from(campaignFiles)
      .where(
        and(
          eq(campaignFiles.campaignId, campaignId),
          eq(campaignFiles.kind, kind),
        ),
      )
      .limit(1);

    if (!existing) return null;

    await tx
      .delete(campaignFiles)
      .where(
        and(
          eq(campaignFiles.campaignId, campaignId),
          eq(campaignFiles.kind, kind),
        ),
      );

    await tx
      .update(campaigns)
      .set({ updatedAt: new Date() })
      .where(eq(campaigns.id, campaignId));

    await tx.insert(processingEvents).values({
      campaignId,
      message: `${label} file removed`,
      metadata: { kind },
    });

    return { pathname: existing.pathname };
  });
}
