import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  MAX_NO_PROGRESS_MS,
  MAX_RUN_MS,
  MAX_TICK_ITERATIONS,
  MAX_UNCLAIMED_WAIT_MS,
  TICK_INTERVAL_MS,
  TICK_TIMEOUT_MS,
  TickTimeoutError,
  UNCLAIMED_BACKOFF_BASE_MS,
  UNCLAIMED_BACKOFF_MAX_MS,
  canContinueTicking,
  decideStart,
  decideTick,
  describeCampaign,
  freshDriveState,
  isCampaignComplete,
  isTickTimeout,
  runQualificationDrive,
  stopNotice,
  tickTimeoutNotice,
} from "../src/lib/qualification-run.ts";

describe("Qualification start response", () => {
  it("only proceeds when the route confirms a new run started", () => {
    assert.deepEqual(decideStart({ ok: true, started: true }), {
      kind: "started",
    });
  });

  it("reports the blocking existing job when alreadyRunning is true", () => {
    const decision = decideStart({
      ok: true,
      started: false,
      alreadyRunning: true,
      campaign: { status: "processing", stage: "company_fit" },
    });

    assert.equal(decision.kind, "blocked");
    if (decision.kind !== "blocked") return;
    assert.match(decision.message, /already running/);
    assert.match(decision.message, /no new run was started/);
  });

  it("uses the actual campaign status and stage when nothing started", () => {
    const decision = decideStart(
      {
        ok: true,
        started: false,
        alreadyRunning: false,
        campaign: { status: "completed", stage: "done" },
      },
      (stage) => `stage:${stage}`,
    );

    assert.equal(decision.kind, "blocked");
    if (decision.kind !== "blocked") return;
    assert.match(decision.message, /did not start/);
    assert.match(decision.message, /completed/);
    assert.match(decision.message, /stage:done/);
  });

  it("does not treat a response with no started flag as started", () => {
    assert.equal(decideStart(null).kind, "blocked");
    assert.equal(decideStart({ ok: true }).kind, "blocked");
  });
});

describe("Qualification tick response", () => {
  it("keeps ticking while a job is claimed, work remains and rows are scored", () => {
    const { action, state } = decideTick({
      body: {
        ok: true,
        claimed: true,
        hasMore: true,
        processed: { companies: 2, titles: 0, leads: 0 },
      },
      state: freshDriveState(),
      now: 1_000,
    });

    assert.equal(action.kind, "continue");
    assert.equal(state.ticks, 1);
    assert.equal(state.stalledTicks, 0);
    assert.equal(state.idleSince, null);
  });

  it("counts a claimed tick that reports no work as idle but keeps ticking", () => {
    const { action, state } = decideTick({
      body: { ok: true, claimed: true, hasMore: true },
      state: freshDriveState(),
      now: 1_000,
    });

    assert.equal(action.kind, "continue");
    assert.equal(state.stalledTicks, 1);
    assert.equal(state.idleSince, 1_000);
  });

  it("does not stop a zero-row tick before the no-progress window elapses", () => {
    const first = decideTick({
      body: { ok: true, claimed: true, hasMore: true },
      state: freshDriveState(),
      now: 1_000,
    });

    assert.equal(first.action.kind, "continue");
    assert.equal(first.state.idleSince, 1_000);

    const almost = decideTick({
      body: { ok: true, claimed: true, hasMore: true },
      state: first.state,
      now: 1_000 + MAX_NO_PROGRESS_MS - 1,
    });

    assert.equal(almost.action.kind, "continue");

    const expired = decideTick({
      body: { ok: true, claimed: true, hasMore: true },
      state: almost.state,
      now: 1_000 + MAX_NO_PROGRESS_MS,
    });

    assert.equal(expired.action.kind, "stopped");
    if (expired.action.kind !== "stopped") return;
    assert.match(expired.action.message, /scored no rows/);
  });

  it("does not stop a healthy run that reports some zero-row ticks", () => {
    let state = freshDriveState();

    for (let index = 0; index < 200; index += 1) {
      const decided = decideTick({
        body:
          index % 3 === 0
            ? { ok: true, claimed: true, hasMore: true }
            : {
                ok: true,
                claimed: true,
                hasMore: true,
                processed: { companies: 2, titles: 0, leads: 0 },
              },
        state,
        now: index * 5_000,
      });

      state = decided.state;
      assert.equal(decided.action.kind, "continue");
    }
  });

  it("resets the idle window when a tick scores work again", () => {
    const stalled = decideTick({
      body: { ok: true, claimed: true, hasMore: true },
      state: { ...freshDriveState(), ticks: 5, stalledTicks: 3, idleSince: 0 },
      now: 10_000,
    });

    assert.equal(stalled.state.idleSince, 0);
    assert.equal(stalled.state.stalledTicks, 4);

    const worked = decideTick({
      body: {
        ok: true,
        claimed: true,
        hasMore: true,
        processed: { companies: 2, titles: 0, leads: 0 },
      },
      state: stalled.state,
      now: 20_000,
    });

    assert.equal(worked.action.kind, "continue");
    assert.equal(worked.state.idleSince, null);
    assert.equal(worked.state.stalledTicks, 0);
  });

  it("waits with a growing backoff for an unclaimed active job", () => {
    const first = decideTick({
      body: {
        ok: true,
        claimed: false,
        busy: true,
        hasMore: true,
        campaign: { status: "processing", stage: "company_fit" },
      },
      state: freshDriveState(),
      now: 1_000,
    });

    assert.equal(first.action.kind, "wait");
    if (first.action.kind !== "wait") return;
    assert.equal(first.action.retryInMs, UNCLAIMED_BACKOFF_BASE_MS);
    assert.equal(first.state.waitingSince, 1_000);

    const second = decideTick({
      body: { ok: true, claimed: false, busy: true, hasMore: true },
      state: first.state,
      now: 2_000,
    });

    assert.equal(second.action.kind, "wait");
    if (second.action.kind !== "wait") return;
    assert.equal(second.action.retryInMs, UNCLAIMED_BACKOFF_BASE_MS * 2);
    assert.equal(second.state.unclaimedWaits, 2);
  });

  it("caps the unclaimed backoff and never exceeds the wait budget", () => {
    const decided = decideTick({
      body: { ok: true, claimed: false, busy: true, hasMore: true },
      state: {
        ...freshDriveState(),
        waitingSince: 0,
        unclaimedWaits: 40,
      },
      now: 0,
    });

    assert.equal(decided.action.kind, "wait");
    if (decided.action.kind !== "wait") return;
    assert.equal(decided.action.retryInMs, UNCLAIMED_BACKOFF_MAX_MS);
    assert.ok(decided.action.retryInMs <= MAX_UNCLAIMED_WAIT_MS);
  });

  it("stops after the unclaimed wait budget without claiming a live lease", () => {
    const limit = 3_000;
    let state = freshDriveState();
    let now = 0;
    let message: string | null = null;
    const waits: number[] = [];

    for (let index = 0; index < 20; index += 1) {
      const decided = decideTick({
        body: {
          ok: true,
          claimed: false,
          busy: true,
          hasMore: true,
          campaign: { status: "queued", stage: "company_fit" },
        },
        state,
        now,
        maxUnclaimedWaitMs: limit,
      });

      state = decided.state;

      if (decided.action.kind === "wait") {
        waits.push(decided.action.retryInMs);
        now += decided.action.retryInMs;
        continue;
      }

      assert.equal(decided.action.kind, "stopped");
      if (decided.action.kind !== "stopped") return;
      message = decided.action.message;
      break;
    }

    assert.ok(message);
    assert.deepEqual(waits, [1_000, 2_000]);
    assert.match(message, /after waiting/);
    assert.match(message, /unclaimed/);
    assert.match(message, /paused/);
    assert.match(message, /lease has not expired/);
    // A crashed worker can hold a live lease, so the copy must say how long
    // that lease can keep the job unclaimed before a reload can help.
    assert.match(message, /up to 10 minutes/);
    assert.match(message, /crashed/);
    // The job owner is uncertain: never claim another worker holds the lease.
    assert.doesNotMatch(message, /holds the job lease/);
    assert.doesNotMatch(message, /Another run currently holds/);
  });

  it("finishes normally when no job is claimed and nothing remains", () => {
    const { action } = decideTick({
      body: {
        ok: true,
        claimed: false,
        hasMore: false,
        campaign: { status: "completed", stage: "done" },
      },
      state: freshDriveState(),
      now: 0,
    });

    assert.equal(action.kind, "finished");
    if (action.kind !== "finished") return;
    assert.match(action.message, /completed/);
    assert.match(action.message, /done/);
  });

  it("finishes when the claimed tick reports no more work", () => {
    const { action } = decideTick({
      body: {
        ok: true,
        claimed: true,
        hasMore: false,
        processed: { companies: 12, titles: 0, leads: 0 },
        campaign: { status: "processing", stage: "title_fit" },
      },
      state: freshDriveState(),
      now: 0,
    });

    assert.equal(action.kind, "finished");
    if (action.kind !== "finished") return;
    assert.match(action.message, /title_fit/);
  });

  it("stops at the wall-clock run cap", () => {
    const decided = decideTick({
      body: {
        ok: true,
        claimed: true,
        hasMore: true,
        processed: { companies: 1, titles: 0, leads: 0 },
      },
      state: { ...freshDriveState(), ticks: 5, startedAt: 0 },
      now: MAX_RUN_MS,
      maxRunMs: MAX_RUN_MS,
    });

    assert.equal(decided.action.kind, "stopped");
    if (decided.action.kind !== "stopped") return;
    assert.match(decided.action.message, /of qualification work/);
  });

  it("stops at the hard iteration cap", () => {
    const decided = decideTick({
      body: {
        ok: true,
        claimed: true,
        hasMore: true,
        processed: { companies: 1, titles: 0, leads: 0 },
      },
      state: { ...freshDriveState(), ticks: 9 },
      now: 1_000,
      maxTicks: 10,
    });

    assert.equal(decided.action.kind, "stopped");
    if (decided.action.kind !== "stopped") return;
    assert.match(decided.action.message, /after 10 qualification ticks/);
  });

  it("has default limits that fit the existing tick budgets", () => {
    // One local tick may spend up to 45 s before answering.
    assert.ok(MAX_NO_PROGRESS_MS > 45_000);
    // Stay well below the server's 10-minute job lease.
    assert.ok(MAX_UNCLAIMED_WAIT_MS < 10 * 60_000);
    assert.ok(UNCLAIMED_BACKOFF_BASE_MS < UNCLAIMED_BACKOFF_MAX_MS);
    assert.ok(UNCLAIMED_BACKOFF_MAX_MS <= MAX_UNCLAIMED_WAIT_MS);
    // Above the server's 45 s tick work budget, below the route's 300 s cap.
    assert.ok(TICK_TIMEOUT_MS > 45_000);
    assert.ok(TICK_TIMEOUT_MS < 300_000);
    assert.ok(MAX_TICK_ITERATIONS > 100);
    assert.ok(MAX_RUN_MS >= 60 * 60_000);
    assert.ok(TICK_INTERVAL_MS < UNCLAIMED_BACKOFF_BASE_MS);
  });
});

describe("Qualification drive loop", () => {
  it("drives ticks until the run finishes and reports campaign updates", async () => {
    const bodies = [
      {
        ok: true,
        claimed: true,
        hasMore: true,
        processed: { companies: 4, titles: 0, leads: 0 },
      },
      {
        ok: true,
        claimed: false,
        hasMore: false,
        campaign: { status: "completed", stage: "done" },
      },
    ];
    let now = 0;
    let index = 0;
    const sleeps: number[] = [];
    const statuses: string[] = [];

    const stop = await runQualificationDrive({
      tick: async () => {
        const body = bodies[Math.min(index, bodies.length - 1)];
        index += 1;
        return body;
      },
      sleep: async (ms) => {
        sleeps.push(ms);
        now += ms;
      },
      now: () => now,
      onCampaign: (campaign) => {
        if (campaign?.status) statuses.push(campaign.status);
      },
    });

    assert.equal(stop.kind, "finished");
    assert.equal(stop.ticks, 2);
    assert.deepEqual(sleeps, [TICK_INTERVAL_MS]);
    assert.deepEqual(statuses, ["completed"]);
  });

  it("waits for an unclaimed job and resumes without abandoning it", async () => {
    const bodies = [
      { ok: true, claimed: false, busy: true, hasMore: true },
      { ok: true, claimed: false, busy: true, hasMore: true },
      {
        ok: true,
        claimed: true,
        hasMore: false,
        campaign: { status: "processing", stage: "company_fit" },
      },
    ];
    let now = 0;
    let index = 0;
    const sleeps: number[] = [];

    const stop = await runQualificationDrive({
      tick: async () => {
        const body = bodies[Math.min(index, bodies.length - 1)];
        index += 1;
        return body;
      },
      sleep: async (ms) => {
        sleeps.push(ms);
        now += ms;
      },
      now: () => now,
    });

    assert.equal(stop.kind, "finished");
    assert.equal(stop.ticks, 3);
    // The claimed terminal tick finishes the loop, so only the two waiting
    // ticks sleep (with backoff).
    assert.deepEqual(sleeps, [
      UNCLAIMED_BACKOFF_BASE_MS,
      UNCLAIMED_BACKOFF_BASE_MS * 2,
    ]);
  });

  it("resumes after a timeout by waiting for the previous tick's job", async () => {
    await assert.rejects(
      runQualificationDrive({
        tick: async () => {
          throw new TickTimeoutError();
        },
        sleep: async () => {},
      }),
      (error: unknown) => isTickTimeout(error),
    );

    // The server may still hold the lease, so the resumed drive waits for the
    // unclaimed job instead of assuming that the previous tick failed.
    const bodies = [
      { ok: true, claimed: false, busy: true, hasMore: true },
      {
        ok: true,
        claimed: true,
        hasMore: false,
        campaign: { status: "processing", stage: "title_fit" },
      },
    ];
    let index = 0;
    let now = 0;
    const sleeps: number[] = [];

    const stop = await runQualificationDrive({
      tick: async () => {
        const body = bodies[Math.min(index, bodies.length - 1)];
        index += 1;
        return body;
      },
      sleep: async (ms) => {
        sleeps.push(ms);
        now += ms;
      },
      now: () => now,
    });

    assert.equal(stop.kind, "finished");
    assert.equal(stop.ticks, 2);
    assert.deepEqual(sleeps, [UNCLAIMED_BACKOFF_BASE_MS]);
  });

  it("propagates a failed tick to the caller", async () => {
    await assert.rejects(
      runQualificationDrive({
        tick: async () => {
          throw new Error("A qualification tick failed.");
        },
        sleep: async () => {},
      }),
      /A qualification tick failed/,
    );
  });
});

describe("Tick request timeout", () => {
  it("only classifies its own timeout error", () => {
    assert.equal(isTickTimeout(new TickTimeoutError()), true);
    assert.equal(isTickTimeout(new Error("A qualification tick failed.")), false);
    assert.equal(isTickTimeout(null), false);
  });

  it("says a timed-out request is not proof that the run failed", () => {
    const notice = tickTimeoutNotice();

    assert.equal(notice.tone, "warning");
    assert.match(notice.title, /timed out/);
    assert.match(notice.message, /stopped waiting/);
    assert.match(notice.message, /not proof that the run failed/);
    assert.match(notice.message, /[Rr]eload/);
  });

  it("surfaces a timed-out tick to the drive caller", async () => {
    await assert.rejects(
      runQualificationDrive({
        tick: async () => {
          throw new TickTimeoutError();
        },
        sleep: async () => {},
      }),
      (error: unknown) => isTickTimeout(error),
    );
  });

  it("offers Continue only for an unfinished campaign after a timeout", () => {
    assert.equal(
      canContinueTicking({
        timedOut: true,
        campaign: { status: "processing" },
      }),
      true,
    );
    assert.equal(
      canContinueTicking({
        timedOut: false,
        campaign: { status: "processing" },
      }),
      false,
    );
    assert.equal(
      canContinueTicking({
        timedOut: true,
        campaign: { status: "completed" },
      }),
      false,
    );
  });
});

describe("Stop notices", () => {
  it("clears the notice once the campaign completed", () => {
    assert.equal(
      stopNotice({
        stop: { kind: "stopped", message: "No worker claimed this job." },
        campaign: { status: "completed", stage: "done" },
      }),
      null,
    );
  });

  it("keeps a warning for a run that is still unclaimed or paused", () => {
    const notice = stopNotice({
      stop: {
        kind: "stopped",
        message: "No worker claimed this campaign's job.",
      },
      campaign: { status: "paused", stage: "company_fit" },
    });

    assert.ok(notice);
    assert.equal(notice.tone, "warning");
    assert.equal(notice.title, "Qualification ticking paused");
    assert.match(notice.message, /No worker claimed/);
  });

  it("keeps an informational notice when the run finished early", () => {
    const notice = stopNotice({
      stop: { kind: "finished", message: "No qualification job was left." },
      campaign: { status: "processing", stage: "title_fit" },
    });

    assert.ok(notice);
    assert.equal(notice.tone, "info");
    assert.equal(notice.title, "Qualification ticking stopped");
  });

  it("only treats a completed status as complete", () => {
    assert.equal(isCampaignComplete({ status: "completed" }), true);
    assert.equal(isCampaignComplete({ status: "processing" }), false);
    assert.equal(isCampaignComplete({ status: "failed" }), false);
    assert.equal(isCampaignComplete(null), false);
  });
});

describe("Campaign summary text", () => {
  it("falls back when the campaign state is missing", () => {
    assert.equal(describeCampaign(null), "in an unknown state");
    assert.equal(describeCampaign({}), "in an unknown state");
  });

  it("formats the stage and keeps the raw status", () => {
    assert.equal(
      describeCampaign(
        { status: "queued", stage: "post_fit" },
        (stage) => stage.toUpperCase(),
      ),
      'status "queued", stage "POST_FIT"',
    );
  });
});
