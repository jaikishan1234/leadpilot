/**
 * Pure response handling for the browser-driven qualification runner.
 *
 * `POST /api/campaigns/[id]/qualify` answers with `started` and
 * `alreadyRunning`, and `POST /api/campaigns/[id]/tick` answers with
 * `claimed`, `busy`, `hasMore`, `done` and `processed`. The runner used to
 * read only `hasMore` and `campaign`, so "no new run was started" and "no job
 * was claimed" silently became a no-op or an endless poll. These helpers make
 * those states explicit and unit testable, without touching the server side.
 */

export interface QualificationCampaignSummary {
  status?: string;
  stage?: string;
}

export interface QualificationStartResponse {
  ok?: boolean;
  started?: boolean;
  alreadyRunning?: boolean;
  campaign?: QualificationCampaignSummary | null;
}

export interface QualificationTickResponse {
  ok?: boolean;
  claimed?: boolean;
  busy?: boolean;
  hasMore?: boolean;
  done?: boolean;
  processed?: {
    companies?: number;
    titles?: number;
    leads?: number;
  } | null;
  campaign?: QualificationCampaignSummary | null;
}

export type StageFormatter = (stage: string) => string;

/* -------------------------------------------------------------------------- */
/* Limits                                                                      */
/* -------------------------------------------------------------------------- */

/** Normal pause between two tick requests. */
export const TICK_INTERVAL_MS = 250;

/**
 * Hard safety bound on tick requests in one drive loop, so a response the
 * helpers misread can never poll for ever. The wall-clock limits below are the
 * ones that normally stop a loop; this one is only a last-resort backstop.
 */
export const MAX_TICK_ITERATIONS = 2_000;

/**
 * How long consecutive claimed ticks may report zero scored rows before the
 * runner stops.
 *
 * A single tick can spend up to `WORKER_TIME_BUDGET_MS` (45 s by default for a
 * browser tick) or the 4 s cron worker budget before it answers. Three minutes
 * is always longer than one slow local tick, so a healthy tick that happens to
 * score nothing cannot stop the run; a run whose claimed ticks keep scoring
 * nothing stops within three minutes of the last scored row.
 */
export const MAX_NO_PROGRESS_MS = 3 * 60_000;

/**
 * How long the runner waits for a worker to claim the campaign's job before it
 * stops and explains the situation.
 *
 * The server leases a claimed job for 10 minutes, so this budget stays far
 * below one lease lifetime: the runner never waits out an entire lease, it
 * stops while the job is still unclaimed and lets the user reload.
 */
export const MAX_UNCLAIMED_WAIT_MS = 2 * 60_000;

/** First backoff for an unclaimed active job. */
export const UNCLAIMED_BACKOFF_BASE_MS = 1_000;

/** Backoff ceiling for an unclaimed active job (slower than a normal tick). */
export const UNCLAIMED_BACKOFF_MAX_MS = 8_000;

/**
 * Wall-clock cap for one drive loop. At the 45 s local tick budget this is
 * about 80 slow ticks, and far more 4 s cron ticks; it exists only so a run
 * that keeps reporting progress without ever finishing cannot poll all day.
 */
export const MAX_RUN_MS = 60 * 60_000;

/**
 * Client timeout for one `/tick` request.
 *
 * The route allows 300 s, but the server stops a tick's work after
 * `WORKER_TIME_BUDGET_MS` (45 s by default), so 60 s leaves room for a slow
 * tick to answer without waiting out the whole route budget.
 */
export const TICK_TIMEOUT_MS = 60_000;

function identityStage(stage: string): string {
  return stage;
}

function formatSeconds(milliseconds: number): string {
  const seconds = Math.max(1, Math.round(milliseconds / 1_000));
  return `${seconds} s`;
}

export function describeCampaign(
  campaign: QualificationCampaignSummary | null | undefined,
  formatStage: StageFormatter = identityStage,
): string {
  const status = campaign?.status?.trim();
  const stage = campaign?.stage?.trim();
  if (!status && !stage) return "in an unknown state";

  const parts: string[] = [];
  if (status) parts.push(`status "${status}"`);
  if (stage) parts.push(`stage "${formatStage(stage)}"`);
  return parts.join(", ");
}

export type StartDecision =
  | { kind: "started" }
  | { kind: "blocked"; message: string };

/**
 * Decide whether the qualify response means a new run actually started. Only a
 * confirmed `started: true` may proceed into the tick loop.
 */
export function decideStart(
  body: QualificationStartResponse | null | undefined,
  formatStage: StageFormatter = identityStage,
): StartDecision {
  if (body?.started === true) return { kind: "started" };

  if (body?.alreadyRunning === true) {
    return {
      kind: "blocked",
      message:
        "A qualification job is already running for this campaign, so no new run was started. Wait for that run to finish, or reload this page to pick up its ticking.",
    };
  }

  return {
    kind: "blocked",
    message: `Qualification did not start. Campaign: ${describeCampaign(
      body?.campaign,
      formatStage,
    )}.`,
  };
}

/* -------------------------------------------------------------------------- */
/* Drive loop state                                                            */
/* -------------------------------------------------------------------------- */

export interface DriveState {
  /** Tick responses handled in this drive loop. */
  ticks: number;
  /** First tick timestamp of this loop, used for the wall-clock run cap. */
  startedAt: number | null;
  /** First unclaimed tick of the current wait streak, null when not waiting. */
  waitingSince: number | null;
  /** Consecutive unclaimed ticks, used as the backoff exponent. */
  unclaimedWaits: number;
  /** First claimed tick since the last scored rows, null while making progress. */
  idleSince: number | null;
  /** Consecutive claimed ticks that scored nothing, for messages only. */
  stalledTicks: number;
}

export function freshDriveState(): DriveState {
  return {
    ticks: 0,
    startedAt: null,
    waitingSince: null,
    unclaimedWaits: 0,
    idleSince: null,
    stalledTicks: 0,
  };
}

export type TickAction =
  | { kind: "continue" }
  | { kind: "wait"; retryInMs: number }
  | { kind: "finished"; message: string }
  | { kind: "stopped"; message: string };

export interface DriveLimits {
  maxTicks?: number;
  maxRunMs?: number;
  maxNoProgressMs?: number;
  maxUnclaimedWaitMs?: number;
  backoffBaseMs?: number;
  backoffMaxMs?: number;
}

/**
 * Decide what one tick response means for the client drive loop.
 *
 * - `claimed: false` with `hasMore: true` means the campaign's job is active
 *   but unclaimed. That says nothing about whether another worker holds a live
 *   lease: the job may be paused, waiting for a retry, or leased by a worker
 *   whose lease has not expired. Keep trying with a growing backoff until the
 *   wall-clock wait budget runs out, then stop and say so.
 * - `claimed: false` with `hasMore: false`, or a claimed tick with
 *   `hasMore: false`, means the run is over.
 * - Otherwise keep ticking, but stop when claimed ticks score nothing for
 *   `maxNoProgressMs`, when the run exceeds `maxRunMs`, or after `maxTicks`.
 */
export function decideTick(
  input: {
    body: QualificationTickResponse | null | undefined;
    state: DriveState;
    now?: number;
    formatStage?: StageFormatter;
  } & DriveLimits,
): { action: TickAction; state: DriveState } {
  const { body } = input;
  const formatStage = input.formatStage ?? identityStage;
  const now = input.now ?? Date.now();
  const maxTicks = input.maxTicks ?? MAX_TICK_ITERATIONS;
  const maxRunMs = input.maxRunMs ?? MAX_RUN_MS;
  const maxNoProgressMs = input.maxNoProgressMs ?? MAX_NO_PROGRESS_MS;
  const maxUnclaimedWaitMs = input.maxUnclaimedWaitMs ?? MAX_UNCLAIMED_WAIT_MS;
  const backoffBaseMs = input.backoffBaseMs ?? UNCLAIMED_BACKOFF_BASE_MS;
  const backoffMaxMs = input.backoffMaxMs ?? UNCLAIMED_BACKOFF_MAX_MS;

  const ticks = input.state.ticks + 1;
  const startedAt = input.state.startedAt ?? now;
  const campaignText = describeCampaign(body?.campaign, formatStage);

  if (body?.claimed !== true) {
    if (body?.hasMore === true) {
      const waitingSince = input.state.waitingSince ?? now;
      const retryInMs = Math.min(
        backoffBaseMs * 2 ** Math.min(input.state.unclaimedWaits, 16),
        backoffMaxMs,
      );
      const waitedMs = now - waitingSince;
      const state: DriveState = {
        ...input.state,
        ticks,
        startedAt,
        waitingSince,
        unclaimedWaits: input.state.unclaimedWaits + 1,
      };

      if (waitedMs + retryInMs > maxUnclaimedWaitMs) {
        return {
          state,
          action: {
            kind: "stopped",
            message:
              `No worker claimed this campaign's job, so ticking stopped after waiting ${formatSeconds(
                waitedMs,
              )}. The job is still unclaimed: it may be paused, waiting for a scheduled retry, or leased to another worker whose 10-minute lease has not expired yet. If another worker crashed and left an active lease, you may need to wait up to 10 minutes before reloading this page to try again. Campaign: ${campaignText}.`,
          },
        };
      }

      return { state, action: { kind: "wait", retryInMs } };
    }

    // No job is left to claim, so the run is over.
    return {
      state: {
        ...input.state,
        ticks,
        startedAt,
        waitingSince: null,
        unclaimedWaits: 0,
      },
      action: {
        kind: "finished",
        message: `No qualification job was left to run. Campaign: ${campaignText}.`,
      },
    };
  }

  if (body?.hasMore !== true) {
    return {
      state: {
        ...input.state,
        ticks,
        startedAt,
        waitingSince: null,
        unclaimedWaits: 0,
      },
      action: {
        kind: "finished",
        message: `Qualification ticking finished. Campaign: ${campaignText}.`,
      },
    };
  }

  const worked =
    (body?.processed?.companies ?? 0) +
      (body?.processed?.titles ?? 0) +
      (body?.processed?.leads ?? 0) >
    0;
  const stalledTicks = worked ? 0 : input.state.stalledTicks + 1;
  const idleSince = worked ? null : input.state.idleSince ?? now;
  const state: DriveState = {
    ticks,
    startedAt,
    waitingSince: null,
    unclaimedWaits: 0,
    idleSince,
    stalledTicks,
  };

  if (idleSince !== null && now - idleSince >= maxNoProgressMs) {
    return {
      state,
      action: {
        kind: "stopped",
        message: `Ticking stopped after ${stalledTicks} claimed ticks scored no rows over ${formatSeconds(
          now - idleSince,
        )}. Campaign: ${campaignText}. Reload the page to continue.`,
      },
    };
  }

  if (now - startedAt >= maxRunMs) {
    return {
      state,
      action: {
        kind: "stopped",
        message: `Ticking stopped after ${formatSeconds(
          now - startedAt,
        )} of qualification work (${ticks} ticks) without finishing. Campaign: ${campaignText}. Reload the page to continue.`,
      },
    };
  }

  if (ticks >= maxTicks) {
    return {
      state,
      action: {
        kind: "stopped",
        message: `Stopped after ${ticks} qualification ticks without finishing. Campaign: ${campaignText}. Reload the page to continue.`,
      },
    };
  }

  return { state, action: { kind: "continue" } };
}

/* -------------------------------------------------------------------------- */
/* Stop notices                                                                */
/* -------------------------------------------------------------------------- */

export interface RunnerNotice {
  tone: "info" | "warning";
  title: string;
  message: string;
}

export function isCampaignComplete(
  campaign: QualificationCampaignSummary | null | undefined,
): boolean {
  return campaign?.status?.trim() === "completed";
}

/**
 * Decide which notice to show when a drive loop stops.
 *
 * A completed campaign owns its own completion copy, so a warning from an
 * earlier stop is stale and must be cleared. Runs that are still genuinely
 * blocked or stopped keep their notice, and a warning never claims that
 * another worker holds a live lease.
 */
export function stopNotice(input: {
  stop: { kind: "finished" | "stopped"; message: string };
  campaign?: QualificationCampaignSummary | null;
}): RunnerNotice | null {
  if (isCampaignComplete(input.campaign)) return null;

  const finished = input.stop.kind === "finished";
  return {
    tone: finished ? "info" : "warning",
    title: finished ? "Qualification ticking stopped" : "Qualification ticking paused",
    message: input.stop.message,
  };
}

/**
 * The browser stopped waiting for a `/tick` response.
 *
 * This only says the client gave up on that request, never that the server
 * failed: the server may still finish the tick and release its job lease.
 */
export class TickTimeoutError extends Error {
  constructor(message = "The qualification tick request timed out.") {
    super(message);
    this.name = "TickTimeoutError";
  }
}

export function isTickTimeout(error: unknown): error is TickTimeoutError {
  return error instanceof TickTimeoutError;
}

/**
 * Notice shown when the client gives up on a `/tick` request.
 *
 * A timeout is not proof that the run failed, so the copy says the server may
 * still be working and asks the user to reload rather than to restart.
 */
export function tickTimeoutNotice(): RunnerNotice {
  return {
    tone: "warning",
    title: "Qualification tick timed out",
    message: `The browser stopped waiting for a qualification tick after ${formatSeconds(
      TICK_TIMEOUT_MS,
    )}. The server may still finish that tick and release its job lease, so the timeout is not proof that the run failed. Reload this page in a minute or two to resume ticking.`,
  };
}

/**
 * Whether the runner may offer Continue after a client-side tick timeout.
 *
 * Only that timeout leaves a run resumable, and a completed campaign is
 * never resumable, so no other stop or error shows the button.
 */
export function canContinueTicking(input: {
  timedOut: boolean;
  campaign?: QualificationCampaignSummary | null;
}): boolean {
  return input.timedOut && !isCampaignComplete(input.campaign);
}

/* -------------------------------------------------------------------------- */
/* Drive loop                                                                  */
/* -------------------------------------------------------------------------- */

export interface DriveStop {
  kind: "finished" | "stopped";
  message: string;
  ticks: number;
  campaign?: QualificationCampaignSummary | null;
}

/**
 * Drive the tick loop until `decideTick` finishes or stops it. `tick` and
 * `sleep` are injected so the loop is testable without a network or timers.
 * A rejected `tick` propagates to the caller.
 */
export async function runQualificationDrive<
  T extends QualificationTickResponse,
>(input: {
  tick: () => Promise<T>;
  sleep: (ms: number) => Promise<void>;
  onCampaign?: (campaign: T["campaign"]) => void;
  now?: () => number;
  formatStage?: StageFormatter;
  limits?: DriveLimits;
}): Promise<DriveStop> {
  let state = freshDriveState();

  for (;;) {
    const body = await input.tick();
    if (input.onCampaign) input.onCampaign(body.campaign);

    const decided = decideTick({
      body,
      state,
      now: input.now?.(),
      formatStage: input.formatStage,
      ...input.limits,
    });
    state = decided.state;

    if (decided.action.kind === "continue") {
      await input.sleep(TICK_INTERVAL_MS);
      continue;
    }

    if (decided.action.kind === "wait") {
      await input.sleep(decided.action.retryInMs);
      continue;
    }

    return {
      kind: decided.action.kind,
      message: decided.action.message,
      ticks: state.ticks,
      campaign: body.campaign,
    };
  }
}
