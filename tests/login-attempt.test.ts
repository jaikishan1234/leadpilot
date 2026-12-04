import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  LOGIN_INVALID_MESSAGE,
  LOGIN_RATE_LIMITED_MESSAGE,
  attemptLogin,
  type LoginAttemptDependencies,
} from "../src/lib/auth/login-attempt.ts";

const EXPECTED_PASSWORD = "correct horse battery staple";

interface Recorder {
  rateLimitCalls: number;
  verifyCalls: number;
  sessionCalls: number;
  missingConfigCalls: number;
}

function createDependencies(
  overrides: Partial<LoginAttemptDependencies> = {},
): { dependencies: LoginAttemptDependencies; recorder: Recorder } {
  const recorder: Recorder = {
    rateLimitCalls: 0,
    verifyCalls: 0,
    sessionCalls: 0,
    missingConfigCalls: 0,
  };

  const dependencies: LoginAttemptDependencies = {
    checkRateLimit: async () => {
      recorder.rateLimitCalls += 1;
    },
    getExpectedPassword: () => EXPECTED_PASSWORD,
    verifyPassword: (provided, expected) => {
      recorder.verifyCalls += 1;
      return provided === expected;
    },
    createSession: async () => {
      recorder.sessionCalls += 1;
    },
    onMissingConfiguration: () => {
      recorder.missingConfigCalls += 1;
    },
    ...overrides,
  };

  return { dependencies, recorder };
}

describe("Login attempt orchestration", () => {
  it("checks the rate limit before verifying the password", async () => {
    const order: string[] = [];
    const { dependencies } = createDependencies({
      checkRateLimit: async () => {
        order.push("rate-limit");
      },
      verifyPassword: () => {
        order.push("verify");
        return true;
      },
    });

    const result = await attemptLogin(EXPECTED_PASSWORD, dependencies);

    assert.deepEqual(result, { ok: true });
    assert.deepEqual(order, ["rate-limit", "verify"]);
  });

  it("does not verify the password when the limiter rejects", async () => {
    let verified = false;
    const { dependencies } = createDependencies({
      checkRateLimit: async () => {
        throw new Error("rate limited");
      },
      verifyPassword: () => {
        verified = true;
        return true;
      },
    });

    const result = await attemptLogin(EXPECTED_PASSWORD, dependencies);

    assert.deepEqual(result, {
      ok: false,
      error: LOGIN_RATE_LIMITED_MESSAGE,
    });
    assert.equal(verified, false);
  });

  it("returns the generic message for a wrong password", async () => {
    const { dependencies, recorder } = createDependencies();

    const result = await attemptLogin("wrong password", dependencies);

    assert.deepEqual(result, {
      ok: false,
      error: LOGIN_INVALID_MESSAGE,
    });
    assert.equal(recorder.verifyCalls, 1);
    assert.equal(recorder.sessionCalls, 0);
  });

  it("returns the same generic message when auth is not configured", async () => {
    const { dependencies, recorder } = createDependencies({
      getExpectedPassword: () => null,
    });

    const result = await attemptLogin(EXPECTED_PASSWORD, dependencies);

    assert.deepEqual(result, {
      ok: false,
      error: LOGIN_INVALID_MESSAGE,
    });
    assert.equal(recorder.verifyCalls, 0);
    assert.equal(recorder.missingConfigCalls, 1);
  });

  it("rejects empty, oversized, and non-string passwords without verifying", async () => {
    for (const value of ["", "x".repeat(1_025), null, undefined]) {
      const { dependencies, recorder } = createDependencies();

      const result = await attemptLogin(value, dependencies);

      assert.deepEqual(result, {
        ok: false,
        error: LOGIN_INVALID_MESSAGE,
      });
      assert.equal(recorder.verifyCalls, 0);
    }
  });

  it("creates the session only after the password matches", async () => {
    const { dependencies, recorder } = createDependencies();

    const result = await attemptLogin(EXPECTED_PASSWORD, dependencies);

    assert.deepEqual(result, { ok: true });
    assert.equal(recorder.rateLimitCalls, 1);
    assert.equal(recorder.verifyCalls, 1);
    assert.equal(recorder.sessionCalls, 1);
  });
});
