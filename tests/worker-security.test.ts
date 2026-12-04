import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";

import {
  handleWorkerRequest,
  type WorkerRouteDependencies,
} from "../src/lib/worker-route.ts";

// ---------------------------------------------------------------------------
// Pure worker-route security tests. These import no `server-only`, Next.js, or
// database modules: every dependency is injected.
// ---------------------------------------------------------------------------

const SECRET = "s".repeat(48);
const CAMPAIGN_ID = "campaign-internal-123";
const JOB_ID = "job-internal-456";

function makeRequest(authorization?: string | null): Request {
  const headers: Record<string, string> = {};
  if (authorization !== undefined && authorization !== null) {
    headers.authorization = authorization;
  }
  return new Request("https://app.example/api/cron/qualification", {
    method: "POST",
    headers,
  });
}

interface Recorder {
  databaseConfiguredCalls: number;
  eligibleCalls: number;
  tickCalls: number;
  tickCampaignIds: string[];
  tickBudgets: number[];
}

function createDependencies(
  overrides: Partial<WorkerRouteDependencies> = {},
): { dependencies: WorkerRouteDependencies; recorder: Recorder } {
  const recorder: Recorder = {
    databaseConfiguredCalls: 0,
    eligibleCalls: 0,
    tickCalls: 0,
    tickCampaignIds: [],
    tickBudgets: [],
  };

  const dependencies: WorkerRouteDependencies = {
    resolveSecret: () => SECRET,
    isDatabaseConfigured: () => {
      recorder.databaseConfiguredCalls += 1;
      return true;
    },
    getEligibleCampaignJobs: async () => {
      recorder.eligibleCalls += 1;
      return [{ campaignId: CAMPAIGN_ID }];
    },
    runQualificationTick: async (campaignId, timeBudgetMs) => {
      recorder.tickCalls += 1;
      recorder.tickCampaignIds.push(campaignId);
      recorder.tickBudgets.push(timeBudgetMs);
      return {
        claimed: true,
        done: true,
        hasMore: false,
        processed: { companies: 1, titles: 2, leads: 3 },
      };
    },
    now: () => 1_000,
    ...overrides,
  };

  return { dependencies, recorder };
}

async function silenceConsoleError<T>(fn: () => Promise<T>): Promise<T> {
  const original = console.error;
  console.error = () => {};
  try {
    return await fn();
  } finally {
    console.error = original;
  }
}

async function assertUnauthorized(
  response: Response,
  recorder: Recorder,
): Promise<void> {
  assert.equal(response.status, 401);
  assert.deepEqual(await response.json(), {
    ok: false,
    error: "unauthorized",
  });
  // Authentication must short-circuit before any database or worker call.
  assert.equal(recorder.databaseConfiguredCalls, 0);
  assert.equal(recorder.eligibleCalls, 0);
  assert.equal(recorder.tickCalls, 0);
}

describe("Worker authentication responses", () => {
  it("returns 401 for a missing authorization header", async () => {
    const { dependencies, recorder } = createDependencies();

    const response = await handleWorkerRequest(makeRequest(), dependencies);

    await assertUnauthorized(response, recorder);
  });

  it("returns 401 for a malformed authorization header", async () => {
    for (const header of [
      "Basic dXNlcjpwYXNz",
      "Bearer",
      `Token ${SECRET}`,
      `Bearer ${SECRET} extra`,
    ]) {
      const { dependencies, recorder } = createDependencies();

      const response = await handleWorkerRequest(
        makeRequest(header),
        dependencies,
      );

      await assertUnauthorized(response, recorder);
    }
  });

  it("returns 401 for an incorrect secret of the same length", async () => {
    const { dependencies, recorder } = createDependencies();

    const response = await handleWorkerRequest(
      makeRequest(`Bearer ${"x".repeat(SECRET.length)}`),
      dependencies,
    );

    await assertUnauthorized(response, recorder);
  });

  it("returns 401 for an incorrect secret of a different length", async () => {
    const { dependencies, recorder } = createDependencies();

    const response = await handleWorkerRequest(
      makeRequest("Bearer short"),
      dependencies,
    );

    await assertUnauthorized(response, recorder);
  });

  it("uses the same generic body for every authentication failure", async () => {
    const bodies = await Promise.all(
      [null, "Basic abc", "Bearer wrong-secret"].map(async (header) => {
        const { dependencies } = createDependencies();
        const response = await handleWorkerRequest(
          makeRequest(header),
          dependencies,
        );
        return { status: response.status, body: await response.json() };
      }),
    );

    assert.deepEqual(bodies, [
      { status: 401, body: { ok: false, error: "unauthorized" } },
      { status: 401, body: { ok: false, error: "unauthorized" } },
      { status: 401, body: { ok: false, error: "unauthorized" } },
    ]);
  });
});

describe("Worker configuration fail-closed behavior", () => {
  it("returns a generic 500 when the secret is missing", async () => {
    const { dependencies, recorder } = createDependencies({
      resolveSecret: () => undefined,
    });

    const response = await handleWorkerRequest(makeRequest(), dependencies);

    assert.equal(response.status, 500);
    assert.deepEqual(await response.json(), {
      ok: false,
      error: "internal_error",
    });
    assert.equal(recorder.databaseConfiguredCalls, 0);
    assert.equal(recorder.eligibleCalls, 0);
    assert.equal(recorder.tickCalls, 0);
  });

  it("returns a generic 500 when the secret is too weak", async () => {
    const { dependencies, recorder } = createDependencies({
      resolveSecret: () => "too-short",
    });

    const response = await handleWorkerRequest(
      makeRequest("Bearer too-short"),
      dependencies,
    );

    assert.equal(response.status, 500);
    assert.deepEqual(await response.json(), {
      ok: false,
      error: "internal_error",
    });
    assert.equal(recorder.databaseConfiguredCalls, 0);
    assert.equal(recorder.eligibleCalls, 0);
    assert.equal(recorder.tickCalls, 0);
  });

  it("does not distinguish missing configuration from unexpected errors", async () => {
    const missing = createDependencies({ resolveSecret: () => undefined });
    const failing = createDependencies({
      getEligibleCampaignJobs: async () => {
        throw new Error("database unavailable");
      },
    });

    const missingResponse = await handleWorkerRequest(
      makeRequest(),
      missing.dependencies,
    );
    const failingResponse = await silenceConsoleError(() =>
      handleWorkerRequest(makeRequest(`Bearer ${SECRET}`), failing.dependencies),
    );

    assert.equal(missingResponse.status, failingResponse.status);
    assert.deepEqual(
      await missingResponse.json(),
      await failingResponse.json(),
    );
  });
});

describe("Worker authorization ordering", () => {
  it("authenticates before checking database configuration", async () => {
    let databaseChecked = false;
    const { dependencies, recorder } = createDependencies({
      isDatabaseConfigured: () => {
        databaseChecked = true;
        return true;
      },
    });

    const response = await handleWorkerRequest(
      makeRequest("Bearer wrong-secret"),
      dependencies,
    );

    assert.equal(response.status, 401);
    assert.equal(databaseChecked, false);
    assert.equal(recorder.eligibleCalls, 0);
    assert.equal(recorder.tickCalls, 0);
  });

  it("authenticates before discovering eligible campaigns", async () => {
    const { dependencies, recorder } = createDependencies();

    const response = await handleWorkerRequest(
      makeRequest("Bearer wrong-secret"),
      dependencies,
    );

    assert.equal(response.status, 401);
    assert.equal(recorder.eligibleCalls, 0);
    assert.equal(recorder.tickCalls, 0);
  });

  it("returns a generic 500 when the database is not configured", async () => {
    const { dependencies, recorder } = createDependencies({
      isDatabaseConfigured: () => false,
    });

    const response = await handleWorkerRequest(
      makeRequest(`Bearer ${SECRET}`),
      dependencies,
    );

    assert.equal(response.status, 500);
    assert.deepEqual(await response.json(), {
      ok: false,
      error: "internal_error",
    });
    assert.equal(recorder.eligibleCalls, 0);
    assert.equal(recorder.tickCalls, 0);
  });
});

describe("Worker success responses", () => {
  it("permits normal execution after successful authorization", async () => {
    const { dependencies, recorder } = createDependencies();

    const response = await handleWorkerRequest(
      makeRequest(`Bearer ${SECRET}`),
      dependencies,
    );

    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), {
      ok: true,
      processed: 1,
      failed: 0,
      results: [
        {
          claimed: true,
          done: true,
          hasMore: false,
          processed: { companies: 1, titles: 2, leads: 3 },
          failed: false,
        },
      ],
    });
    assert.equal(recorder.eligibleCalls, 1);
    assert.equal(recorder.tickCalls, 1);
    assert.deepEqual(recorder.tickCampaignIds, [CAMPAIGN_ID]);
    assert.deepEqual(recorder.tickBudgets, [4_000]);
  });

  it("returns only aggregate status when there are no eligible campaigns", async () => {
    const { dependencies } = createDependencies({
      getEligibleCampaignJobs: async () => [],
    });

    const response = await handleWorkerRequest(
      makeRequest(`Bearer ${SECRET}`),
      dependencies,
    );

    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), {
      ok: true,
      processed: 0,
      failed: 0,
      results: [],
    });
  });

  it("never includes campaign or job identifiers in the success body", async () => {
    const { dependencies } = createDependencies({
      getEligibleCampaignJobs: async () => [
        { campaignId: CAMPAIGN_ID, jobId: JOB_ID },
      ],
    });

    const response = await handleWorkerRequest(
      makeRequest(`Bearer ${SECRET}`),
      dependencies,
    );
    const text = await response.text();

    assert.equal(response.status, 200);
    assert.equal(text.includes(CAMPAIGN_ID), false);
    assert.equal(text.includes(JOB_ID), false);
  });
});

describe("Worker unexpected errors", () => {
  it("returns a generic 500 without the exception message", async () => {
    const { dependencies } = createDependencies({
      getEligibleCampaignJobs: async () => {
        throw new Error("postgres password hunter2 leaked");
      },
    });

    const response = await silenceConsoleError(() =>
      handleWorkerRequest(makeRequest(`Bearer ${SECRET}`), dependencies),
    );
    const text = await response.text();

    assert.equal(response.status, 500);
    assert.deepEqual(JSON.parse(text), {
      ok: false,
      error: "internal_error",
    });
    assert.equal(text.includes("hunter2"), false);
    assert.equal(text.includes("postgres"), false);
  });

  it("returns a generic 500 when a dependency throws a non-Error", async () => {
    const { dependencies } = createDependencies({
      isDatabaseConfigured: () => {
        throw "raw string failure";
      },
    });

    const response = await silenceConsoleError(() =>
      handleWorkerRequest(makeRequest(`Bearer ${SECRET}`), dependencies),
    );

    assert.equal(response.status, 500);
    assert.deepEqual(await response.json(), {
      ok: false,
      error: "internal_error",
    });
  });
});

describe("Worker partial failures", () => {
  it("reports the failure count without leaking campaign IDs or messages", async () => {
    const { dependencies, recorder } = createDependencies({
      maxCampaignsPerRun: 2,
      getEligibleCampaignJobs: async () => [
        { campaignId: "campaign-a" },
        { campaignId: "campaign-b" },
      ],
      runQualificationTick: async (campaignId, timeBudgetMs) => {
        recorder.tickCalls += 1;
        recorder.tickCampaignIds.push(campaignId);
        recorder.tickBudgets.push(timeBudgetMs);

        if (campaignId === "campaign-a") {
          throw new Error("provider key sk-live-secret rejected");
        }

        return {
          claimed: true,
          done: false,
          hasMore: true,
          processed: { companies: 4, titles: 5, leads: 6 },
        };
      },
    });

    const response = await silenceConsoleError(() =>
      handleWorkerRequest(makeRequest(`Bearer ${SECRET}`), dependencies),
    );
    const text = await response.text();
    const body = JSON.parse(text);

    assert.equal(response.status, 200);
    assert.equal(body.ok, true);
    assert.equal(body.processed, 2);
    assert.equal(body.failed, 1);
    assert.equal(body.results.length, 2);
    assert.equal(body.results[0].failed, true);
    assert.equal(body.results[1].failed, false);
    assert.equal(text.includes("campaign-a"), false);
    assert.equal(text.includes("campaign-b"), false);
    assert.equal(text.includes("sk-live-secret"), false);
    assert.deepEqual(recorder.tickCampaignIds, ["campaign-a", "campaign-b"]);
  });

  it("keeps processing later campaigns after one fails", async () => {
    const { dependencies, recorder } = createDependencies({
      maxCampaignsPerRun: 3,
      getEligibleCampaignJobs: async () => [
        { campaignId: "campaign-a" },
        { campaignId: "campaign-b" },
        { campaignId: "campaign-c" },
      ],
      runQualificationTick: async (campaignId, timeBudgetMs) => {
        recorder.tickCalls += 1;
        recorder.tickCampaignIds.push(campaignId);
        recorder.tickBudgets.push(timeBudgetMs);

        if (campaignId === "campaign-b") {
          throw new Error("transient provider failure");
        }

        return {
          claimed: true,
          done: true,
          hasMore: false,
          processed: { companies: 1, titles: 1, leads: 1 },
        };
      },
    });

    const response = await silenceConsoleError(() =>
      handleWorkerRequest(makeRequest(`Bearer ${SECRET}`), dependencies),
    );
    const body = await response.json();

    assert.equal(response.status, 200);
    assert.equal(body.processed, 3);
    assert.equal(body.failed, 1);
    assert.deepEqual(recorder.tickCampaignIds, [
      "campaign-a",
      "campaign-b",
      "campaign-c",
    ]);
  });
});

// ---------------------------------------------------------------------------
// Workflow assertions. These guard the security-sensitive shell behavior
// without invoking GitHub Actions or any external service.
// ---------------------------------------------------------------------------

describe("Qualification worker workflow", () => {
  const workflow = readFileSync(
    new URL(
      "../.github/workflows/qualification-worker.yml",
      import.meta.url,
    ),
    "utf8",
  );

  it("reads the URL and secret from GitHub Actions secrets", () => {
    assert.match(
      workflow,
      /LEADPILOT_WORKER_URL:\s*\$\{\{\s*secrets\.LEADPILOT_WORKER_URL\s*\}\}/,
    );
    assert.match(
      workflow,
      /LEADPILOT_WORKER_SECRET:\s*\$\{\{\s*secrets\.LEADPILOT_WORKER_SECRET\s*\}\}/,
    );
    assert.equal(workflow.includes("set -x"), false);
  });

  it("does not let curl print the endpoint URL on failure", () => {
    assert.match(workflow, /curl -s -w/);
    assert.equal(workflow.includes("curl -sS"), false);
    assert.equal(/https?:\/\//.test(workflow), false);
  });

  it("passes the secret as a bearer header without echoing it", () => {
    assert.match(
      workflow,
      /-H "Authorization: Bearer \$\{LEADPILOT_WORKER_SECRET\}"/,
    );
    // The secret variable may only appear in the curl header and the env
    // binding, never in an echo statement.
    assert.equal(/echo[^\n]*LEADPILOT_WORKER_SECRET/.test(workflow), false);
    assert.equal(/echo[^\n]*LEADPILOT_WORKER_URL/.test(workflow), false);
  });

  it("prints the response body only after a 200 status", () => {
    const failureIndex = workflow.indexOf('if [ "$http_code" != "200" ]');
    const bodyIndex = workflow.indexOf('echo "Response body:');
    const exitIndex = workflow.indexOf("exit 1", failureIndex);

    assert.notEqual(failureIndex, -1);
    assert.notEqual(bodyIndex, -1);
    assert.notEqual(exitIndex, -1);
    assert.ok(
      bodyIndex > exitIndex,
      "the response body must be printed after the failure branch exits",
    );
  });

  it("does not print the response body in the failure branch", () => {
    const failureStart = workflow.indexOf('if [ "$http_code" != "200" ]');
    const failureEnd = workflow.indexOf("fi", failureStart);
    const failureBranch = workflow.slice(failureStart, failureEnd);

    assert.equal(failureBranch.includes("$body"), false);
    assert.equal(failureBranch.includes("$response"), false);
    assert.equal(failureBranch.includes('echo "Response body:'), false);
  });

  it("fails the step on any non-200 status", () => {
    assert.match(
      workflow,
      /if \[ "\$http_code" != "200" \]; then[\s\S]*?exit 1/,
    );
  });

  it("preserves the schedule, manual dispatch, timeout, and concurrency", () => {
    assert.match(workflow, /schedule:/);
    assert.match(workflow, /workflow_dispatch:/);
    assert.match(workflow, /timeout-minutes:\s*5/);
    assert.match(workflow, /concurrency:/);
    assert.match(workflow, /group:\s*qualification-worker/);
    assert.match(workflow, /cancel-in-progress:\s*false/);
  });
});
