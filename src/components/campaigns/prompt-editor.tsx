"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { ClipboardCopy, RefreshCw, Save, Sparkles } from "lucide-react";

import { Alert } from "@/components/ui/alert";
import { buttonClassName } from "@/components/ui/button";
import {
  extractIcpAction,
  resetPromptsAction,
  savePromptsAction,
} from "@/app/(dashboard)/campaigns/[id]/prompts/actions";

type Feedback = { tone: "success" | "error" | "info"; message: string } | null;

function PromptField({
  label,
  value,
  onChange,
  onCopy,
  disabled,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  onCopy: () => void;
  disabled: boolean;
}) {
  return (
    <section className="rounded-xl border border-border bg-surface p-5">
      <div className="flex items-center justify-between gap-3">
        <h2 className="text-sm font-semibold text-zinc-900">{label}</h2>
        <div className="flex items-center gap-2">
          <span className="text-xs tabular-nums text-muted">
            {value.length.toLocaleString()} chars
          </span>
          <button
            type="button"
            onClick={onCopy}
            disabled={disabled || !value}
            className={buttonClassName({ variant: "ghost", size: "sm" })}
          >
            <ClipboardCopy className="size-3.5" aria-hidden />
            Copy
          </button>
        </div>
      </div>
      <textarea
        value={value}
        onChange={(event) => onChange(event.target.value)}
        disabled={disabled}
        spellCheck={false}
        className="mt-3 h-96 w-full resize-y rounded-lg border border-border bg-zinc-50 p-4 font-mono text-xs leading-relaxed text-zinc-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-zinc-900/20 disabled:opacity-70"
      />
    </section>
  );
}

export function PromptEditor({
  campaignId,
  companyPrompt,
  titlePrompt,
  warnings,
}: {
  campaignId: string;
  companyPrompt: string | null;
  titlePrompt: string | null;
  warnings: string[];
}) {
  const router = useRouter();
  const [company, setCompany] = useState(companyPrompt ?? "");
  const [title, setTitle] = useState(titlePrompt ?? "");
  const [feedback, setFeedback] = useState<Feedback>(null);
  const [isPending, startTransition] = useTransition();

  const disabled = isPending;

  function copy(value: string, label: string) {
    if (!value) return;
    void navigator.clipboard
      .writeText(value)
      .then(() => setFeedback({ tone: "info", message: `${label} copied.` }))
      .catch(() =>
        setFeedback({
          tone: "error",
          message: "The clipboard is not available in this browser.",
        }),
      );
  }

  function save() {
    startTransition(async () => {
      const result = await savePromptsAction({
        campaignId,
        companyPrompt: company,
        titlePrompt: title,
      });
      if (result.ok) {
        setFeedback({
          tone: "success",
          message: `Prompts saved as version ${result.data.promptVersion}.`,
        });
        router.refresh();
      } else {
        setFeedback({ tone: "error", message: result.error.message });
      }
    });
  }

  function reset() {
    if (
      !window.confirm(
        "Replace both prompts with the generated defaults? Your edits will be lost.",
      )
    ) {
      return;
    }
    startTransition(async () => {
      const result = await resetPromptsAction(campaignId);
      if (result.ok) {
        setFeedback({
          tone: "success",
          message: `Prompts reset to generated version ${result.data.promptVersion}.`,
        });
        router.refresh();
      } else {
        setFeedback({ tone: "error", message: result.error.message });
      }
    });
  }

  function extract() {
    startTransition(async () => {
      const result = await extractIcpAction(campaignId);
      if (result.ok) {
        setFeedback({
          tone: "success",
          message: result.data.promptsGenerated
            ? "ICP extracted and prompts generated."
            : "ICP extracted. Your existing prompts were kept.",
        });
        router.refresh();
      } else {
        setFeedback({ tone: "error", message: result.error.message });
      }
    });
  }

  return (
    <div className="space-y-4">
      {feedback ? (
        <Alert tone={feedback.tone} title={feedback.tone === "error" ? "Could not save" : undefined}>
          {feedback.message}
        </Alert>
      ) : null}

      {warnings.length > 0 ? (
        <Alert tone="warning" title="ICP extraction warnings">
          <ul className="list-disc space-y-1 pl-4">
            {warnings.map((warning) => (
              <li key={warning}>{warning}</li>
            ))}
          </ul>
        </Alert>
      ) : null}

      <Alert tone="info" title="Output format is fixed">
        The editable text is the instruction body. A JSON output contract is
        appended automatically at request time and cannot be edited, so a saved
        prompt cannot break response parsing.
      </Alert>

      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={extract}
          disabled={disabled}
          className={buttonClassName({ variant: "secondary", size: "sm" })}
        >
          <Sparkles className="size-3.5" aria-hidden />
          {isPending ? "Working…" : "Extract ICP & fill prompts"}
        </button>
        <button
          type="button"
          onClick={save}
          disabled={disabled || !company.trim() || !title.trim()}
          className={buttonClassName({ variant: "primary", size: "sm" })}
        >
          <Save className="size-3.5" aria-hidden />
          Save prompts
        </button>
        <button
          type="button"
          onClick={reset}
          disabled={disabled}
          className={buttonClassName({ variant: "ghost", size: "sm" })}
        >
          <RefreshCw className="size-3.5" aria-hidden />
          Reset to generated
        </button>
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <PromptField
          label="Company-fit prompt"
          value={company}
          onChange={setCompany}
          onCopy={() => copy(company, "Company-fit prompt")}
          disabled={disabled}
        />
        <PromptField
          label="Title-fit prompt"
          value={title}
          onChange={setTitle}
          onCopy={() => copy(title, "Title-fit prompt")}
          disabled={disabled}
        />
      </div>
    </div>
  );
}
