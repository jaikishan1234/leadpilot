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
import {
  canContinueTicking,
  decideStart,
  isCampaignComplete,
  isTickTimeout,
  runQualificationDrive,
  stopNotice,
  TICK_TIMEOUT_MS,
  TickTimeoutError,
  tickTimeoutNotice,
  type QualificationStartResponse,
  type QualificationTickResponse,
  type RunnerNotice,
} from "@/lib/qualification-run";

interface Readiness {
  hasCsv: boolean;
  hasIcp: boolean;
  leadsImported: boolean;
  hasPrompts: boolean;
  databaseConfigured: boolean;
  llmConfigured: boolean;
}

interface QualificationStartBody extends QualificationStartResponse {
  campaign?: CampaignProgressPayload | null;
  error?: { message?: string };
}

interface QualificationTickBody extends QualificationTickResponse {
  campaign?: CampaignProgressPayload | null;
  error?: { message?: string };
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
  const [notice, setNotice] = useState<RunnerNotice | null>(null);
  // True while the last stop was a client-side tick timeout, which the
  // Continue button can resume.
  const [timedOut, setTimedOut] = useState(false);
  const drivingRef = useRef(false);
  // Guards the `/qualify` request itself: `drive()` only sets `drivingRef`
  // once a run has started, so without this a second click while the first
  // start request is in flight would post `/qualify` again.
  const startingRef = useRef(false);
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

  // Keep the campaign and its notices in sync. A completed campaign owns its
  // own completion copy, so an earlier warning must not survive the refresh.
  const applyCampaign = useCallback((next: CampaignProgressPayload) => {
    if (!mountedRef.current) return;
    setCampaign(next);
    if (isCampaignComplete(next)) {
      setNotice(null);
      setTimedOut(false);
    }
  }, []);

  const drive = useCallback(async () => {
    if (drivingRef.current) return;
    drivingRef.current = true;
    setPhase("running");
    setError(null);
    setNotice(null);

    try {
      // Stops when the run finishes or when a bounded limit is reached: the
      // unclaimed wait budget, the no-progress window, the run wall clock or
      // the hard iteration cap.
      const stop = await runQualificationDrive<QualificationTickBody>({
        tick: async () => {
          // Only a timeout aborts this request, and `AbortSignal.timeout`
          // leaves no timer to clear. A timeout stops the loop but never
          // claims the server-side tick failed.
          const signal = AbortSignal.timeout(TICK_TIMEOUT_MS);
          try {
            const response = await fetch(`/api/campaigns/${campaignId}/tick`, {
              method: "POST",
              signal,
            });
            const body = (await response.json()) as QualificationTickBody;
            if (!response.ok) {
              throw new Error(
                body.error?.message ?? "A qualification tick failed.",
              );
            }
            return body;
          } catch (tickError) {
            if (signal.aborted) throw new TickTimeoutError();
            throw tickError;
          }
        },
        sleep,
        formatStage,
        onCampaign: (next) => {
          if (next) applyCampaign(next);
        },
      });

      if (mountedRef.current) {
        setNotice(stopNotice({ stop, campaign: stop.campaign }));
        setTimedOut(false);
        setPhase("idle");
      }
      router.refresh();
    } catch (tickError) {
      if (mountedRef.current) {
        if (isTickTimeout(tickError)) {
          // The browser stopped waiting, not the server: keep the run
          // resumable with a notice instead of an error, and stop driving.
          setNotice(tickTimeoutNotice());
          setTimedOut(true);
          setPhase("idle");
        } else {
          setError(
            tickError instanceof Error
              ? tickError.message
              : "Qualification failed.",
          );
          setTimedOut(false);
          setPhase("error");
        }
      }
      router.refresh();
    } finally {
      drivingRef.current = false;
    }
  }, [applyCampaign, campaignId, router]);

  // Resume after a client-side tick timeout without a new run: this calls the
  // existing drive loop, so `/qualify` is never posted again and
  // `drivingRef` still blocks concurrent loops. The server may still hold
  // the job lease, so the resumed drive waits for the unclaimed job.
  const resume = useCallback(() => {
    setTimedOut(false);
    setNotice(null);
    void drive();
  }, [drive]);

  const start = useCallback(async () => {
    if (startingRef.current || drivingRef.current) return;
    startingRef.current = true;
    setPhase("running");
    setError(null);
    setNotice(null);
    setTimedOut(false);

    try {
      const response = await fetch(`/api/campaigns/${campaignId}/qualify`, {
        method: "POST",
      });
      const body = (await response.json()) as QualificationStartBody;

      if (!response.ok) {
        throw new Error(
          body.error?.message ?? "Qualification could not be started.",
        );
      }

      if (body.campaign && mountedRef.current) {
        applyCampaign(body.campaign);
      }

      // The route answers `ok: true` with `started: false` when nothing new
      // was queued, so never enter the tick loop as if a run had started.
      const decision = decideStart(body, formatStage);
      if (decision.kind === "blocked") {
        if (mountedRef.current) {
          setNotice({
            tone: "warning",
            title: "Qualification was not started",
            message: decision.message,
          });
          setPhase("idle");
        }
        return;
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
    } finally {
      startingRef.current = false;
    }
  }, [applyCampaign, campaignId, drive]);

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
        if (body.campaign) applyCampaign(body.campaign);
      } catch {
        // Polling is best-effort; the tick loop is authoritative.
      }
    }, 2_000);

    return () => window.clearInterval(timer);
  }, [active, applyCampaign, campaignId]);

  const progress = campaign.progress;

  const missing: string[] = [];
  if (!readiness.hasCsv) missing.push("Upload the leads CSV");
  if (!readiness.hasIcp) missing.push("Upload the ICP PDF");
  if (!readiness.leadsImported) missing.push("Import the CSV");
  if (!readiness.hasPrompts) missing.push("Extract the ICP and generate prompts");
  if (!readiness.databaseConfigured) missing.push("Configure the database");
  if (!readiness.llmConfigured) missing.push("Configure GEMINI_API_KEY");

  const canContinue = canContinueTicking({ timedOut, campaign });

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

      {notice ? (
        <Alert tone={notice.tone} title={notice.title} className="mt-4">
          {notice.message}
          {canContinue ? (
            <div className="mt-3">
              <button
                type="button"
                onClick={resume}
                className={buttonClassName({ variant: "secondary", size: "sm" })}
              >
                <Play className="size-3.5" aria-hidden />
                Continue
              </button>
            </div>
          ) : null}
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
