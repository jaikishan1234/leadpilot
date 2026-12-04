import { notFound } from "next/navigation";

import { CampaignFilesPanel } from "@/components/campaigns/campaign-files-panel";
import type { SerializedCampaignFile } from "@/components/campaigns/file-slot";
import { FILE_KIND_RULES, type CampaignFileKind } from "@/lib/file-rules";
import { requirePageSession } from "@/server/auth/session";
import { getCampaignWithFiles } from "@/server/db/queries/files";
import { getStorageMode } from "@/server/storage";
import { getMaxFileBytes } from "@/server/validation/campaign";

export const dynamic = "force-dynamic";

export const metadata = { title: "Files" };

function uploadErrorMessage(value: string | string[] | undefined): string | null {
  if (!value) return null;

  const raw = Array.isArray(value) ? value.join(",") : value;
  const kinds = raw
    .split(",")
    .map((part) => part.trim())
    .filter((part): part is CampaignFileKind => part === "csv" || part === "icp");

  if (kinds.length === 0) return null;

  const labels = [...new Set(kinds)].map(
    (kind) => FILE_KIND_RULES[kind].label,
  );

  return `The campaign was created, but these uploads did not finish: ${labels.join(
    ", ",
  )}. Use the cards below to retry.`;
}

export default async function CampaignFilesPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ uploadError?: string | string[] }>;
}) {
  await requirePageSession();

  const { id } = await params;
  const { uploadError } = await searchParams;

  const result = await getCampaignWithFiles(id);
  if (!result) notFound();

  const { campaign, files } = result;

  const serialized: SerializedCampaignFile[] = files.map((file) => ({
    id: file.id,
    kind: file.kind,
    fileName: file.fileName,
    mimeType: file.mimeType,
    sizeBytes: file.sizeBytes,
    createdAt: file.createdAt.toISOString(),
  }));

  return (
    <div>
      <div className="mb-4">
        <h2 className="text-sm font-semibold text-zinc-900">Campaign files</h2>
        <p className="mt-1 max-w-2xl text-sm text-muted">
          Upload, replace, or remove the leads CSV and ICP PDF. Replacing a file
          keeps the campaign and swaps the stored file record.
        </p>
      </div>

      <CampaignFilesPanel
        campaignId={campaign.id}
        files={serialized}
        storageMode={getStorageMode()}
        limits={{
          csv: getMaxFileBytes("csv"),
          icp: getMaxFileBytes("icp"),
        }}
        initialError={uploadErrorMessage(uploadError)}
        icpWarnings={campaign.icpWarnings}
        icpExtracted={Boolean(campaign.icpData && campaign.icpText)}
      />
    </div>
  );
}
