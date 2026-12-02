"use client";

import clsx from "clsx";
import { Loader2, Trash2, X } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useId, useState } from "react";

import { Alert } from "@/components/ui/alert";
import { buttonClassName } from "@/components/ui/button";
import { deleteCampaignAction } from "@/server/actions/campaigns";

export function DeleteCampaignButton({
  campaignId,
  campaignName,
}: {
  campaignId: string;
  campaignName: string;
}) {
  const router = useRouter();
  const titleId = useId();
  const descriptionId = useId();

  const [open, setOpen] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;

    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape" && !pending) {
        setOpen(false);
        setError(null);
      }
    }

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, pending]);

  async function confirmDelete() {
    setPending(true);
    setError(null);

    const result = await deleteCampaignAction(campaignId);
    if (!result.ok) {
      setError(result.error.message);
      setPending(false);
      return;
    }

    setOpen(false);
    setPending(false);
    router.push("/campaigns");
  }

  return (
    <>
      <button
        type="button"
        onClick={() => {
          setOpen(true);
          setError(null);
        }}
        className={buttonClassName({ variant: "secondary", size: "sm" })}
      >
        <Trash2 className="size-3.5 text-red-600" aria-hidden />
        Delete campaign
      </button>

      {open ? (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-zinc-950/40 p-4"
          role="presentation"
          onClick={() => {
            if (!pending) {
              setOpen(false);
              setError(null);
            }
          }}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby={titleId}
            aria-describedby={descriptionId}
            onClick={(event) => event.stopPropagation()}
            className="w-full max-w-md rounded-xl border border-border bg-surface p-6 shadow-xl"
          >
            <div className="flex items-start justify-between gap-4">
              <div>
                <h2 id={titleId} className="text-base font-semibold text-zinc-900">
                  Delete campaign?
                </h2>
                <p id={descriptionId} className="mt-1 text-sm text-muted">
                  This permanently deletes{" "}
                  <span className="font-medium text-zinc-900">
                    {campaignName}
                  </span>
                  , its uploaded files, leads, and processing history. This
                  cannot be undone.
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  if (!pending) {
                    setOpen(false);
                    setError(null);
                  }
                }}
                disabled={pending}
                aria-label="Close"
                className="rounded-md p-1 text-muted hover:bg-zinc-100 hover:text-zinc-900 disabled:opacity-50"
              >
                <X className="size-4" aria-hidden />
              </button>
            </div>

            {error ? (
              <Alert tone="error" title="Could not delete the campaign" className="mt-4">
                {error}
              </Alert>
            ) : null}

            <div className="mt-6 flex justify-end gap-2">
              <button
                type="button"
                autoFocus
                disabled={pending}
                onClick={() => {
                  setOpen(false);
                  setError(null);
                }}
                className={buttonClassName({ variant: "secondary" })}
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={pending}
                onClick={confirmDelete}
                className={clsx(buttonClassName({ variant: "danger" }), "min-w-36")}
              >
                {pending ? (
                  <>
                    <Loader2 className="size-4 animate-spin" aria-hidden />
                    Deleting…
                  </>
                ) : (
                  "Delete permanently"
                )}
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </>
  );
}
