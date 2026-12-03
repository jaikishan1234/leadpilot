"use client";

import { useActionState } from "react";
import { useFormStatus } from "react-dom";
import { Play } from "lucide-react";

import {
  startImportFromForm,
  type ImportActionResult,
} from "@/app/(dashboard)/campaigns/[id]/import-action";
import { Alert } from "@/components/ui/alert";
import { buttonClassName } from "@/components/ui/button";
import { formatNumber } from "@/lib/format";

function ImportSubmitButton({
  disabled,
  running,
}: {
  disabled: boolean;
  running: boolean;
}) {
  const { pending } = useFormStatus();
  const busy = pending || running;

  return (
    <button
      type="submit"
      disabled={disabled || busy}
      className={buttonClassName({ variant: "primary", size: "sm" })}
    >
      <Play className="size-3.5" aria-hidden />
      {busy ? "Importing…" : "Start Import"}
    </button>
  );
}

export function ImportForm({
  campaignId,
  disabled,
  running,
}: {
  campaignId: string;
  disabled: boolean;
  running: boolean;
}) {
  const [state, formAction] = useActionState<
    ImportActionResult,
    FormData
  >(startImportFromForm, null);

  return (
    <div className="flex w-full max-w-sm flex-col items-end gap-2">
      <form action={formAction}>
        <input name="campaignId" value={campaignId} hidden readOnly />
        <ImportSubmitButton disabled={disabled} running={running} />
      </form>

      {state && !state.ok ? (
        <Alert tone="error" title="Import failed" className="w-full">
          {state.error.message}
        </Alert>
      ) : null}

      {state && state.ok ? (
        <Alert tone="success" title="Import complete" className="w-full">
          Imported {formatNumber(state.data.acceptedLeads)} of{" "}
          {formatNumber(state.data.totalRows)} rows. Dropped or duplicate rows
          are recorded on the Leads page.
        </Alert>
      ) : null}
    </div>
  );
}
