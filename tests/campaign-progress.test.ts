import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  computeCampaignProgress,
  serializeCampaignProgress,
  type ProgressCampaign,
} from "../src/lib/campaign-progress.ts";

function campaign(overrides: Partial<ProgressCampaign> = {}): ProgressCampaign {
  return {
    id: "c1",
    name: "Campaign",
    status: "ready",
    stage: "clean",
    totalImported: 100,
    afterCleaning: 80,
    companiesScored: 0,
    companyFit: 0,
    companyNoFit: 0,
    titlesScored: 0,
    titleFit: 0,
    titleNoFit: 0,
    personalEmailDropped: 0,
    domainMismatchDropped: 0,
    aiErrors: 0,
    finalQualified: 0,
    lastError: null,
    startedAt: null,
    completedAt: null,
    promptsDirty: false,
    llmModelUsed: null,
    ...overrides,
  };
}

describe("Campaign progress", () => {
  it("returns 100 for a completed campaign", () => {
    assert.equal(
      computeCampaignProgress(campaign({ status: "completed", stage: "done" })),
      100,
    );
  });

  it("returns 0 for a failed campaign", () => {
    assert.equal(
      computeCampaignProgress(campaign({ status: "failed" })),
      0,
    );
  });

  it("reports stage-based progress while running", () => {
    assert.equal(
      computeCampaignProgress(campaign({ status: "processing", stage: "clean" })),
      10,
    );
    assert.equal(
      computeCampaignProgress(
        campaign({ status: "processing", stage: "company_fit" }),
      ),
      20,
    );
  });

  it("advances post-fit progress by resolved leads", () => {
    const progress = computeCampaignProgress(
      campaign({
        status: "processing",
        stage: "post_fit",
        afterCleaning: 80,
        finalQualified: 40,
        personalEmailDropped: 0,
        domainMismatchDropped: 0,
      }),
    );
    assert.ok(progress > 80);
    assert.ok(progress < 95);
  });

  it("serializes counters without leaking extra fields", () => {
    const payload = serializeCampaignProgress(
      campaign({ finalQualified: 12, aiErrors: 3 }),
    );
    assert.equal(payload.stats.finalQualified, 12);
    assert.equal(payload.stats.aiErrors, 3);
    assert.equal(payload.progress, 10);
  });
});
