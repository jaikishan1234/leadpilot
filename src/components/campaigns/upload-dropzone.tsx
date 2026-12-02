"use client";

import clsx from "clsx";
import { FileText, Upload, X } from "lucide-react";
import { useId, useRef, useState } from "react";

import {
  FILE_KIND_RULES,
  validateFileSelection,
  type CampaignFileKind,
} from "@/lib/file-rules";
import { formatBytes } from "@/lib/format";

export function UploadDropzone({
  kind,
  file,
  onFileChange,
  maxBytes,
  disabled = false,
  error,
  compact = false,
}: {
  kind: CampaignFileKind;
  file: File | null;
  onFileChange: (file: File | null) => void;
  maxBytes: number;
  disabled?: boolean;
  error?: string | null;
  compact?: boolean;
}) {
  const inputId = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);

  const rule = FILE_KIND_RULES[kind];
  const visibleError = error ?? localError;

  function acceptFile(candidate: File | undefined) {
    if (!candidate) return;

    const result = validateFileSelection(candidate, kind, maxBytes);
    if (!result.ok) {
      setLocalError(result.error ?? "That file cannot be used.");
      onFileChange(null);
      return;
    }

    setLocalError(null);
    onFileChange(candidate);
  }

  function removeFile() {
    setLocalError(null);
    onFileChange(null);
    if (inputRef.current) inputRef.current.value = "";
  }

  return (
    <div className="min-w-0">
      <label
        htmlFor={inputId}
        onDragOver={(event) => {
          if (disabled) return;
          event.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={(event) => {
          if (disabled) return;
          event.preventDefault();
          setDragging(false);
          acceptFile(event.dataTransfer.files?.[0]);
        }}
        className={clsx(
          "block cursor-pointer rounded-xl border border-dashed transition-colors",
          "focus-within:ring-2 focus-within:ring-zinc-900/20 focus-within:ring-offset-2",
          compact ? "px-4 py-5" : "px-5 py-8",
          dragging
            ? "border-zinc-900 bg-zinc-50"
            : "border-zinc-300 bg-surface hover:border-zinc-400 hover:bg-zinc-50/60",
          disabled && "cursor-not-allowed opacity-60 hover:border-zinc-300",
        )}
      >
        <input
          ref={inputRef}
          id={inputId}
          type="file"
          accept={rule.accept}
          disabled={disabled}
          className="sr-only"
          onChange={(event) => acceptFile(event.target.files?.[0])}
        />

        {file ? (
          <div className="flex items-start gap-3">
            <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-emerald-50 text-emerald-700">
              <FileText className="size-4" aria-hidden />
            </span>
            <div className="min-w-0">
              <p className="truncate text-sm font-medium text-zinc-900">
                {file.name}
              </p>
              <p className="mt-0.5 text-xs text-muted">
                {formatBytes(file.size)} · ready to upload
              </p>
            </div>
          </div>
        ) : (
          <div className="text-center">
            <span className="mx-auto grid size-10 place-items-center rounded-lg bg-zinc-100 text-zinc-600">
              <Upload className="size-4" aria-hidden />
            </span>
            <p className="mt-3 text-sm font-medium text-zinc-900">
              Drop your {rule.shortLabel} here, or browse
            </p>
            <p className="mt-1 text-xs text-muted">
              {rule.extensions.join(", ")} · up to {formatBytes(maxBytes)}
            </p>
          </div>
        )}
      </label>

      {file ? (
        <div className="mt-2 flex items-center justify-between gap-3">
          <p className="truncate text-xs text-muted">{rule.label} selected</p>
          <button
            type="button"
            onClick={removeFile}
            disabled={disabled}
            className="inline-flex items-center gap-1 rounded-md px-1.5 py-1 text-xs font-medium text-zinc-600 hover:bg-zinc-100 hover:text-zinc-900 disabled:opacity-50"
          >
            <X className="size-3" aria-hidden />
            Remove
          </button>
        </div>
      ) : null}

      {visibleError ? (
        <p role="alert" className="mt-2 text-xs text-red-700">
          {visibleError}
        </p>
      ) : null}
    </div>
  );
}
