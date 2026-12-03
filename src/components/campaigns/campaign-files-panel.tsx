import { Alert } from "@/components/ui/alert";
import type { CampaignFileKind } from "@/lib/file-rules";
import type { UploadStorageMode } from "@/lib/upload-client";

import { FileSlot, type SerializedCampaignFile } from "./file-slot";

export function CampaignFilesPanel({
  campaignId,
  files,
  storageMode,
  limits,
  initialError,
  icpWarnings,
  icpExtracted,
}: {
  campaignId: string;
  files: SerializedCampaignFile[];
  storageMode: UploadStorageMode;
  limits: Record<CampaignFileKind, number>;
  initialError?: string | null;
  icpWarnings: string[];
  icpExtracted: boolean;
}) {
  const csv = files.find((file) => file.kind === "csv") ?? null;
  const icp = files.find((file) => file.kind === "icp") ?? null;

  return (
    <div className="space-y-4">
      {initialError ? (
        <Alert tone="error" title="One or more uploads did not finish">
          {initialError}
        </Alert>
      ) : null}

      {storageMode === "unconfigured" ? (
        <Alert tone="warning" title="File storage is not configured">
          Production uploads need a Vercel Blob store. Add{" "}
          <code className="rounded bg-white/60 px-1 py-0.5 font-mono text-[0.8em]">
            BLOB_READ_WRITE_TOKEN
          </code>{" "}
          to the environment, then reload this page.
        </Alert>
      ) : null}

      {storageMode === "local" ? (
        <Alert tone="info" title="Using local development storage">
          No Blob token is configured, so files are written to{" "}
          <code className="rounded bg-white/60 px-1 py-0.5 font-mono text-[0.8em]">
            .data/uploads
          </code>{" "}
          on this machine. This fallback is disabled in production.
        </Alert>
      ) : null}

      <Alert tone="info" title="Files are public in production">
        This deployment has no authentication. Uploaded CSVs and PDFs are stored
        in Vercel Blob with public URLs, and anyone who knows a campaign ID can
        view, replace, or delete its files. Do not upload sensitive data.
      </Alert>

      {icp && icpWarnings.length > 0 ? (
        <Alert tone="warning" title="ICP extraction warnings">
          <p>
            Some fields were missing or ambiguous. The generated prompts are
            still editable, but review these before qualifying:
          </p>
          <ul className="mt-2 list-disc space-y-1 pl-4">
            {icpWarnings.map((warning) => (
              <li key={warning}>{warning}</li>
            ))}
          </ul>
        </Alert>
      ) : icp && icpExtracted ? (
        <Alert tone="success" title="ICP extracted">
          The ICP PDF was parsed and the structured fields are stored. Review or
          edit the generated prompts on the Prompts tab.
        </Alert>
      ) : icp ? (
        <Alert tone="info" title="ICP PDF uploaded">
          Extract the ICP on the Prompts tab to generate the company-fit and
          title-fit prompts.
        </Alert>
      ) : null}

      <FileSlot
        campaignId={campaignId}
        kind="csv"
        file={csv}
        storageMode={storageMode}
        maxBytes={limits.csv}
      />

      <FileSlot
        campaignId={campaignId}
        kind="icp"
        file={icp}
        storageMode={storageMode}
        maxBytes={limits.icp}
      />
    </div>
  );
}
