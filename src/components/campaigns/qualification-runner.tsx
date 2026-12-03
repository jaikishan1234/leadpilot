"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { BrainCircuit, Play, RotateCcw } from "lucide-react";

import { Alert } from "@/components/ui/alert";
import { buttonClassName } from "@/components/ui/button";
import {
  type CampaignProgressPayload,
} from "@/lib/campaign-progress";
import { formatStage } from "@/lib/campaign-labels";
import { formatNumber } from "@/lib/format";

interface Readiness {
  hasCsv: boolean;
  hasIcp: boolean;
  leadsImported: boolean;
  hasPrompts: boolean;
  databaseConfigured: boolean;
  llmConfigured: boolean;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function QualificationRunner({
  campaignId,
  initial,
  readiness,
}: {
  campaignId: string;
  initial: CampaignProgressPayload;
  readiness: Readiness;
}) {
  const router = useRouter();
  const [campaign, setCampaign] = useState(initial);
  const [phase, setPhase] = useState<"idle" | "running" | "error">("idle");
  const [error, setError] = useState<string | null>(null);
  const drivingRef = useRef(false);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const active =
    campaign.status === "queued" || campaign.status === "processing";
  const canStart =
    readiness.hasCsv &&
    readiness.hasIcp &&
    readiness.leadsImported &&
    readiness.hasPrompts &&
    readiness.databaseConfigured &&
    readiness.llmConfigured &&
    !active;

  const drive = useCallback(async () => {
    if (drivingRef.current) return;
    drivingRef.current = true;
    setPhase("running");
    setError(null);

    try {
      for (;;) {
        const response = await fetch(`/api/campaigns/${campaignId}/tick`, {
          method: "POST",
        });
        const body = (await response.json()) as {
          ok?: boolean;
          hasMore?: boolean;
          campaign?: CampaignProgressPayload | null;
          error?: { message?: string };
        };

        if (!response.ok) {
          throw new Error(body.error?.message ?? "A qualification tick failed.");
        }

        if (body.campaign && mountedRef.current) {
          setCampaign(body.campaign);
        }

        if (!body.hasMore) break;
        await sleep(250);
      }

      if (mountedRef.current) setPhase("idle");
      router.refresh();
    } catch (tickError) {
      if (mountedRef.current) {
        setError(
          tickError instanceof Error
            ? tickError.message
            : "Qualification failed.",
        );
        setPhase("error");
      }
      router.refresh();
    } finally {
      drivingRef.current = false;
    }
  }, [campaignId, router]);

  const start = useCallback(async () => {
    if (drivingRef.current) return;
    setPhase("running");
    setError(null);

    try {
      const response = await fetch(`/api/campaigns/${campaignId}/qualify`, {
        method: "POST",
      });
      const body = (await response.json()) as {
        ok?: boolean;
        campaign?: CampaignProgressPayload | null;
        error?: { message?: string };
      };

      if (!response.ok) {
        throw new Error(
          body.error?.message ?? "Qualification could not be started.",
        );
      }

      if (body.campaign && mountedRef.current) {
        setCampaign(body.campaign);
      }

      await drive();
    } catch (startError) {
      if (mountedRef.current) {
        setError(
          startError instanceof Error
            ? startError.message
            : "Qualification could not be started.",
        );
        setPhase("error");
      }
    }
  }, [campaignId, drive]);

  // A page refresh during a run should resume ticking automatically. Deferring
  // avoids a synchronous state update in the effect body.
  useEffect(() => {
    if (initial.status !== "queued" && initial.status !== "processing") return;
    const timer = window.setTimeout(() => {
      void drive();
    }, 0);
    return () => window.clearTimeout(timer);
  }, [drive, initial.status]);

  // Light polling keeps the counters fresh while a tick is in flight.
  useEffect(() => {
    if (!active) return;
    const timer = window.setInterval(async () => {
      try {
        const response = await fetch(
          `/api/campaigns/${campaignId}/progress`,
          { cache: "no-store" },
        );
        if (!response.ok) return;
        const body = (await response.json()) as {
          campaign?: CampaignProgressPayload;
        };
        if (body.campaign && mountedRef.current) setCampaign(body.campaign);
      } catch {
        // Polling is best-effort; the tick loop is authoritative.
      }
    }, 2_000);

    return () => window.clearInterval(timer);
  }, [active, campaignId]);

  const progress = campaign.progress;

  const missing: string[] = [];
  if (!readiness.hasCsv) missing.push("Upload the leads CSV");
  if (!readiness.hasIcp) missing.push("Upload the ICP PDF");
  if (!readiness.leadsImported) missing.push("Import the CSV");
  if (!readiness.hasPrompts) missing.push("Extract the ICP and generate prompts");
  if (!readiness.databaseConfigured) missing.push("Configure the database");
  if (!readiness.llmConfigured) missing.push("Configure GEMINI_API_KEY");

  return (
    <section className="rounded-xl border border-border bg-surface p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="flex items-center gap-2 text-sm font-semibold text-zinc-900">
            <BrainCircuit className="size-4 text-zinc-500" aria-hidden />
            AI qualification
          </h2>
          <p className="mt-1 max-w-xl text-xs text-muted">
            Company fit, then title fit, then deterministic email/domain checks.
            Results are cached by exact prompt, model, and input.
          </p>
        </div>

        {active ? (
          <span className="inline-flex items-center gap-2 rounded-full border border-blue-200 bg-blue-50 px-3 py-1 text-xs font-medium text-blue-800">
            <span className="size-1.5 animate-pulse rounded-full bg-blue-500" />
            {formatStage(campaign.stage)}…
          </span>
        ) : campaign.status === "completed" ? (
          <button
            type="button"
            onClick={start}
            disabled={!canStart}
            className={buttonClassName({ variant: "secondary", size: "sm" })}
          >
            <RotateCcw className="size-3.5" aria-hidden />
            Re-run
          </button>
        ) : (
          <button
            type="button"
            onClick={start}
            disabled={!canStart}
            className={buttonClassName({ variant: "primary", size: "sm" })}
          >
            <Play className="size-3.5" aria-hidden />
            {campaign.stats.companiesScored > 0 ? "Re-run qualification" : "Start qualification"}
          </button>
        )}
      </div>

      {error ? (
        <Alert tone="error" title="Qualification error" className="mt-4">
          {error}
        </Alert>
      ) : null}

      {campaign.promptsDirty ? (
        <Alert tone="warning" title="Prompts changed" className="mt-4">
          Prompts changed. Re-run qualification to apply them.
        </Alert>
      ) : null}

      {campaign.stats.aiErrors > 0 ? (
        <Alert tone="warning" title="Some AI batches failed" className="mt-4">
          {formatNumber(campaign.stats.aiErrors)} companies or titles are marked
          as errors. Re-run qualification to retry them; they were not silently
          marked as fits.
        </Alert>
      ) : null}

      {missing.length > 0 ? (
        <Alert tone="info" title="Complete these steps first" className="mt-4">
          <ul className="list-disc space-y-1 pl-4">
            {missing.map((item) => (
              <li key={item}>{item}</li>
            ))}
          </ul>
          {!readiness.hasPrompts ? (
            <p className="mt-2">
              Go to the{" "}
              <Link
                href={`/campaigns/${campaignId}/prompts`}
                className="font-medium underline"
              >
                Prompts tab
              </Link>{" "}
              to extract the ICP and generate editable prompts.
            </p>
          ) : null}
        </Alert>
      ) : null}

      <div className="mt-4">
        <div className="flex items-center justify-between text-xs text-muted">
          <span>{formatStage(campaign.stage)}</span>
          <span className="tabular-nums">{Math.round(progress)}%</span>
        </div>
        <div
          className="mt-1.5 h-2 overflow-hidden rounded-full bg-zinc-100"
          role="progressbar"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={Math.round(progress)}
        >
          <div
            className="h-full rounded-full bg-zinc-900 transition-[width] duration-500"
            style={{ width: `${Math.min(100, Math.max(0, progress))}%` }}
          />
        </div>
      </div>

      <dl className="mt-4 grid grid-cols-2 gap-x-4 gap-y-3 text-sm sm:grid-cols-4">
        <div>
          <dt className="text-xs text-muted">Companies scored</dt>
          <dd className="mt-0.5 font-medium tabular-nums text-zinc-900">
            {formatNumber(campaign.stats.companiesScored)}
          </dd>
        </div>
        <div>
          <dt className="text-xs text-muted">Titles scored</dt>
          <dd className="mt-0.5 font-medium tabular-nums text-zinc-900">
            {formatNumber(campaign.stats.titlesScored)}
          </dd>
        </div>
        <div>
          <dt className="text-xs text-muted">Final qualified</dt>
          <dd className="mt-0.5 font-medium tabular-nums text-zinc-900">
            {formatNumber(campaign.stats.finalQualified)}
          </dd>
        </div>
        <div>
          <dt className="text-xs text-muted">Active model</dt>
          <dd className="mt-0.5 truncate font-medium text-zinc-900">
            {campaign.llmModelUsed ?? "—"}
          </dd>
        </div>
      </dl>

      {campaign.status === "completed" && phase !== "running" ? (
        <p className="mt-4 text-xs text-emerald-700">
          Qualification is complete. Review the fit columns and final list on
          the Leads tab.
        </p>
      ) : null}
    </section>
  );
}
