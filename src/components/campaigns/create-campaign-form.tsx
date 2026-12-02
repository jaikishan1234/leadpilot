"use client";

import clsx from "clsx";
import {
  AlertTriangle,
  CheckCircle2,
  FileText,
  Loader2,
} from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useId, useState, type FormEvent } from "react";

import { Alert } from "@/components/ui/alert";
import { buttonClassName } from "@/components/ui/button";
import {
  FILE_KIND_RULES,
  validateFileSelection,
  type CampaignFileKind,
} from "@/lib/file-rules";
import { formatBytes } from "@/lib/format";
import {
  uploadCampaignFile,
  type UploadStorageMode,
} from "@/lib/upload-client";
import { createCampaignAction } from "@/server/actions/campaigns";

import { UploadDropzone } from "./upload-dropzone";

type Phase = "idle" | "creating" | "uploading";

type ProgressState = Record<CampaignFileKind, number | null>;

interface CreateCampaignFormProps {
  storageMode: UploadStorageMode;
  limits: Record<CampaignFileKind, number>;
}

function ProgressRow({
  kind,
  file,
  phase,
  progress,
  error,
}: {
  kind: CampaignFileKind;
  file: File | null;
  phase: Phase;
  progress: number | null;
  error?: string;
}) {
  const rule = FILE_KIND_RULES[kind];
  const isUploading = phase === "uploading" && file && error === undefined;
  const isDone = progress === 100;
  const waiting = phase !== "idle" && !isUploading && !isDone && !error;

  return (
    <li className="flex items-start gap-3">
      <span
        className={clsx(
          "mt-0.5 grid size-7 shrink-0 place-items-center rounded-full",
          error
            ? "bg-red-50 text-red-600"
            : isDone
              ? "bg-emerald-50 text-emerald-600"
              : "bg-zinc-100 text-zinc-500",
        )}
      >
        {error ? (
          <AlertTriangle className="size-3.5" aria-hidden />
        ) : isDone ? (
          <CheckCircle2 className="size-3.5" aria-hidden />
        ) : (
          <FileText className="size-3.5" aria-hidden />
        )}
      </span>

      <div className="min-w-0 flex-1">
        <div className="flex items-center justify-between gap-3">
          <p className="text-sm font-medium text-zinc-900">{rule.label}</p>
          <p className="text-xs text-muted">
            {error
              ? "Failed"
              : isDone
                ? "Uploaded"
                : isUploading
                  ? progress === null
                    ? "Uploading…"
                    : `${progress}%`
                  : waiting
                    ? "Waiting"
                    : file
                      ? formatBytes(file.size)
                      : "Not selected"}
          </p>
        </div>

        {isUploading ? (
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
        ) : null}

        {error ? (
          <p role="alert" className="mt-1 text-xs text-red-700">
            {error}
          </p>
        ) : null}
      </div>
    </li>
  );
}

export function CreateCampaignForm({
  storageMode,
  limits,
}: CreateCampaignFormProps) {
  const router = useRouter();
  const nameId = useId();

  const [name, setName] = useState("");
  const [csvFile, setCsvFile] = useState<File | null>(null);
  const [icpFile, setIcpFile] = useState<File | null>(null);
  const [phase, setPhase] = useState<Phase>("idle");
  const [progress, setProgress] = useState<ProgressState>({
    csv: null,
    icp: null,
  });
  const [error, setError] = useState<string | null>(null);
  const [fileErrors, setFileErrors] = useState<{
    csv?: string;
    icp?: string;
  }>({});

  const busy = phase !== "idle";
  const disabled = busy || storageMode === "unconfigured";

  function validate(): boolean {
    const nextFileErrors: { csv?: string; icp?: string } = {};
    let valid = true;

    if (!name.trim()) {
      setError("Enter a campaign name.");
      valid = false;
    } else if (name.trim().length > 120) {
      setError("Campaign name must be 120 characters or fewer.");
      valid = false;
    }

    if (!csvFile) {
      nextFileErrors.csv = "Choose a leads CSV file.";
      valid = false;
    } else {
      const result = validateFileSelection(csvFile, "csv", limits.csv);
      if (!result.ok) {
        nextFileErrors.csv = result.error;
        valid = false;
      }
    }

    if (!icpFile) {
      nextFileErrors.icp = "Choose an ICP PDF file.";
      valid = false;
    } else {
      const result = validateFileSelection(icpFile, "icp", limits.icp);
      if (!result.ok) {
        nextFileErrors.icp = result.error;
        valid = false;
      }
    }

    setFileErrors(nextFileErrors);

    if (storageMode === "unconfigured") {
      setError(
        "File storage is not configured. Add BLOB_READ_WRITE_TOKEN before creating a campaign.",
      );
      valid = false;
    }

    return valid;
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);

    if (busy || !validate()) return;

    if (!csvFile || !icpFile) return;

    setPhase("creating");
    setProgress({ csv: null, icp: null });

    const created = await createCampaignAction({ name: name.trim() });
    if (!created.ok) {
      setError(created.error.message);
      setPhase("idle");
      return;
    }

    const campaignId = created.data.campaignId;
    setPhase("uploading");

    const failures: CampaignFileKind[] = [];

    const entries: Array<{ kind: CampaignFileKind; file: File }> = [
      { kind: "csv", file: csvFile },
      { kind: "icp", file: icpFile },
    ];

    for (const entry of entries) {
      setProgress((current) => ({ ...current, [entry.kind]: 0 }));

      const result = await uploadCampaignFile({
        campaignId,
        kind: entry.kind,
        file: entry.file,
        storageMode,
        onProgress: (value) =>
          setProgress((current) => ({ ...current, [entry.kind]: value })),
      });

      if (!result.ok) {
        failures.push(entry.kind);
        setFileErrors((current) => ({
          ...current,
          [entry.kind]: result.error,
        }));
      } else {
        setProgress((current) => ({ ...current, [entry.kind]: 100 }));
      }
    }

    if (failures.length > 0) {
      router.push(
        `/campaigns/${campaignId}/files?uploadError=${failures.join(",")}`,
      );
      return;
    }

    router.push(`/campaigns/${campaignId}?created=1`);
  }

  return (
    <form
      onSubmit={handleSubmit}
      className="rounded-xl border border-border bg-surface p-6 sm:p-8"
      noValidate
    >
      <div>
        <label
          htmlFor={nameId}
          className="block text-sm font-medium text-zinc-900"
        >
          Campaign name
        </label>
        <input
          id={nameId}
          value={name}
          onChange={(event) => setName(event.target.value)}
          maxLength={120}
          autoComplete="off"
          placeholder="e.g. Market research firms — Q1"
          disabled={disabled}
          className="mt-1.5 w-full rounded-lg border border-border bg-surface px-3 py-2 text-sm text-zinc-900 placeholder:text-zinc-400 focus:border-zinc-400 focus:outline-none focus:ring-2 focus:ring-zinc-900/10 disabled:cursor-not-allowed disabled:bg-zinc-50"
        />
        <p className="mt-1 text-xs text-muted">
          A descriptive name helps you find the campaign later.
        </p>
      </div>

      <div className="mt-6 grid gap-4 sm:grid-cols-2">
        <div>
          <p className="mb-2 text-sm font-medium text-zinc-900">
            Leads CSV <span className="text-red-600">*</span>
          </p>
          <UploadDropzone
            kind="csv"
            file={csvFile}
            onFileChange={setCsvFile}
            maxBytes={limits.csv}
            disabled={disabled}
            error={fileErrors.csv}
          />
        </div>

        <div>
          <p className="mb-2 text-sm font-medium text-zinc-900">
            ICP PDF <span className="text-red-600">*</span>
          </p>
          <UploadDropzone
            kind="icp"
            file={icpFile}
            onFileChange={setIcpFile}
            maxBytes={limits.icp}
            disabled={disabled}
            error={fileErrors.icp}
          />
        </div>
      </div>

      {error ? (
        <Alert tone="error" title="Could not create the campaign" className="mt-6">
          {error}
        </Alert>
      ) : null}

      {phase !== "idle" ? (
        <div
          aria-live="polite"
          className="mt-6 rounded-xl border border-border bg-zinc-50/70 p-4"
        >
          <div className="flex items-center gap-2 text-sm font-medium text-zinc-900">
            <Loader2 className="size-4 animate-spin" aria-hidden />
            {phase === "creating"
              ? "Creating the draft campaign…"
              : "Uploading files…"}
          </div>

          <ul className="mt-3 space-y-3">
            <ProgressRow
              kind="csv"
              file={csvFile}
              phase={phase}
              progress={progress.csv}
              error={fileErrors.csv}
            />
            <ProgressRow
              kind="icp"
              file={icpFile}
              phase={phase}
              progress={progress.icp}
              error={fileErrors.icp}
            />
          </ul>
        </div>
      ) : null}

      <div className="mt-6 flex flex-wrap items-center justify-end gap-2">
        <Link
          href="/campaigns"
          aria-disabled={busy}
          onClick={(event) => {
            if (busy) event.preventDefault();
          }}
          className={buttonClassName({
            variant: "secondary",
            className: busy ? "pointer-events-none opacity-60" : undefined,
          })}
        >
          Cancel
        </Link>
        <button
          type="submit"
          disabled={disabled}
          className={buttonClassName({ className: "min-w-36" })}
        >
          {phase === "idle" ? (
            "Create campaign"
          ) : (
            <>
              <Loader2 className="size-4 animate-spin" aria-hidden />
              {phase === "creating" ? "Creating…" : "Uploading…"}
            </>
          )}
        </button>
      </div>
    </form>
  );
}
