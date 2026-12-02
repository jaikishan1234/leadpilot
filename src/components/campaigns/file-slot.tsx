"use client";

import clsx from "clsx";
import {
  Download,
  FileText,
  Loader2,
  RefreshCw,
  Trash2,
} from "lucide-react";
import { useRouter } from "next/navigation";
import { useRef, useState } from "react";

import { Alert } from "@/components/ui/alert";
import { buttonClassName } from "@/components/ui/button";
import {
  FILE_KIND_RULES,
  validateFileSelection,
  type CampaignFileKind,
} from "@/lib/file-rules";
import { formatBytes, formatDateTime } from "@/lib/format";
import {
  uploadCampaignFile,
  type UploadStorageMode,
} from "@/lib/upload-client";
import { removeCampaignFileAction } from "@/server/actions/campaigns";

import { UploadDropzone } from "./upload-dropzone";

export interface SerializedCampaignFile {
  id: string;
  kind: CampaignFileKind;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  createdAt: string;
}

type BusyState = "uploading" | "removing" | null;

export function FileSlot({
  campaignId,
  kind,
  file,
  storageMode,
  maxBytes,
}: {
  campaignId: string;
  kind: CampaignFileKind;
  file: SerializedCampaignFile | null;
  storageMode: UploadStorageMode;
  maxBytes: number;
}) {
  const router = useRouter();
  const inputRef = useRef<HTMLInputElement>(null);
  const rule = FILE_KIND_RULES[kind];

  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [busy, setBusy] = useState<BusyState>(null);
  const [progress, setProgress] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [confirmRemove, setConfirmRemove] = useState(false);

  const uploadDisabled = storageMode === "unconfigured" || busy !== null;

  async function performUpload(candidate: File) {
    const validation = validateFileSelection(candidate, kind, maxBytes);
    if (!validation.ok) {
      setError(validation.error ?? "That file cannot be used.");
      return;
    }

    setBusy("uploading");
    setError(null);
    setProgress(0);

    const result = await uploadCampaignFile({
      campaignId,
      kind,
      file: candidate,
      storageMode,
      onProgress: setProgress,
    });

    if (!result.ok) {
      setError(result.error);
      setBusy(null);
      return;
    }

    setProgress(100);
    setBusy(null);
    setSelectedFile(null);
    if (inputRef.current) inputRef.current.value = "";
    router.refresh();
  }

  async function removeFile() {
    setBusy("removing");
    setError(null);

    const result = await removeCampaignFileAction(campaignId, kind);
    if (!result.ok) {
      setError(result.error.message);
      setBusy(null);
      return;
    }

    setConfirmRemove(false);
    setBusy(null);
    router.refresh();
  }

  return (
    <section className="rounded-xl border border-border bg-surface p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex items-start gap-3">
          <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-zinc-100 text-zinc-600">
            <FileText className="size-4" aria-hidden />
          </span>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-sm font-semibold text-zinc-900">
                {rule.label}
              </h2>
              <span
                className={clsx(
                  "inline-flex items-center rounded-full px-2 py-0.5 text-[11px] font-medium ring-1 ring-inset",
                  file
                    ? "bg-emerald-50 text-emerald-700 ring-emerald-200"
                    : "bg-zinc-100 text-zinc-600 ring-zinc-200",
                )}
              >
                {file ? "Uploaded" : "Missing"}
              </span>
            </div>
            <p className="mt-1 text-xs text-muted">
              {file
                ? `${formatBytes(file.sizeBytes)} · ${file.mimeType} · uploaded ${formatDateTime(file.createdAt)}`
                : `Add the ${rule.shortLabel} file to continue.`}
            </p>
          </div>
        </div>

        {file ? (
          <div className="flex flex-wrap items-center gap-2">
            <a
              href={`/api/campaigns/${campaignId}/files/${kind}/download`}
              className={buttonClassName({ variant: "secondary", size: "sm" })}
            >
              <Download className="size-3.5" aria-hidden />
              Download
            </a>

            <button
              type="button"
              onClick={() => inputRef.current?.click()}
              disabled={uploadDisabled}
              className={buttonClassName({ variant: "secondary", size: "sm" })}
            >
              <RefreshCw className="size-3.5" aria-hidden />
              Replace
            </button>

            <button
              type="button"
              onClick={() => setConfirmRemove(true)}
              disabled={busy !== null}
              className={buttonClassName({ variant: "ghost", size: "sm" })}
            >
              <Trash2 className="size-3.5 text-red-600" aria-hidden />
              Remove
            </button>
          </div>
        ) : null}
      </div>

      {file ? (
        <p className="mt-3 truncate rounded-lg bg-zinc-50 px-3 py-2 text-xs text-zinc-700">
          {file.fileName}
        </p>
      ) : (
        <div className="mt-4">
          <UploadDropzone
            kind={kind}
            file={selectedFile}
            onFileChange={setSelectedFile}
            maxBytes={maxBytes}
            disabled={uploadDisabled}
            compact
          />
          <div className="mt-3 flex justify-end">
            <button
              type="button"
              disabled={!selectedFile || uploadDisabled}
              onClick={() => {
                if (selectedFile) void performUpload(selectedFile);
              }}
              className={buttonClassName({ size: "sm" })}
            >
              {busy === "uploading" ? (
                <>
                  <Loader2 className="size-3.5 animate-spin" aria-hidden />
                  Uploading…
                </>
              ) : (
                "Upload file"
              )}
            </button>
          </div>
        </div>
      )}

      <input
        ref={inputRef}
        type="file"
        accept={rule.accept}
        className="sr-only"
        tabIndex={-1}
        onChange={(event) => {
          const candidate = event.target.files?.[0];
          if (candidate) void performUpload(candidate);
        }}
      />

      {busy === "uploading" ? (
        <div className="mt-4">
          <div className="flex items-center justify-between text-xs text-muted">
            <span>Uploading replacement…</span>
            <span>{progress === null ? "…" : `${progress}%`}</span>
          </div>
          <div
            role="progressbar"
            aria-label={`${rule.label} upload progress`}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={progress ?? undefined}
            className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-zinc-100"
          >
            <div
              className="h-full rounded-full bg-zinc-900 transition-[width]"
              style={{ width: `${progress ?? 8}%` }}
            />
          </div>
        </div>
      ) : null}

      {error ? (
        <Alert tone="error" title="File action failed" className="mt-4">
          {error}
        </Alert>
      ) : null}

      {confirmRemove ? (
        <div className="mt-4 rounded-lg border border-red-200 bg-red-50 p-4">
          <p className="text-sm font-medium text-red-900">
            Remove the {rule.shortLabel} file?
          </p>
          <p className="mt-1 text-xs text-red-800">
            The file record is deleted and the stored file is cleaned up. The
            campaign itself stays in place.
          </p>
          <div className="mt-3 flex justify-end gap-2">
            <button
              type="button"
              disabled={busy !== null}
              onClick={() => setConfirmRemove(false)}
              className={buttonClassName({ variant: "secondary", size: "sm" })}
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={busy !== null}
              onClick={() => void removeFile()}
              className={buttonClassName({ variant: "danger", size: "sm" })}
            >
              {busy === "removing" ? (
                <>
                  <Loader2 className="size-3.5 animate-spin" aria-hidden />
                  Removing…
                </>
              ) : (
                "Remove file"
              )}
            </button>
          </div>
        </div>
      ) : null}
    </section>
  );
}
