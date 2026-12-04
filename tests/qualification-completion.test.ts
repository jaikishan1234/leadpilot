import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  canFinalizeQualification,
  isEligibleImportedLead,
  qualificationCompletionError,
  type LeadQualificationProgress,
} from "../src/lib/qualification-completion.ts";

// Regression for a run that reported "completed" with leads still imported:
// when a company batch's AI call failed, only the company row became `error`.
// Its leads stayed `imported`, and finalize never checked them.

describe("Qualification completion invariant", () => {
  it("treats only imported leads with a company key as eligible", () => {
    const lead = (
      status: string,
      companyKey: string | null,
    ): LeadQualificationProgress => ({ status, companyKey });

    assert.equal(isEligibleImportedLead(lead("imported", "acme")), true);
    assert.equal(isEligibleImportedLead(lead("imported", " acme ")), true);

    // No company key: company fit can never score it, so it must not block.
    assert.equal(isEligibleImportedLead(lead("imported", null)), false);
    assert.equal(isEligibleImportedLead(lead("imported", "")), false);
    assert.equal(isEligibleImportedLead(lead("imported", "   ")), false);

    // Terminal and resolved statuses never block completion.
    assert.equal(isEligibleImportedLead(lead("error", "acme")), false);
    assert.equal(isEligibleImportedLead(lead("qualified", "acme")), false);
    assert.equal(isEligibleImportedLead(lead("company_no_fit", "acme")), false);
  });

  it("refuses to finalize while an eligible imported lead remains", () => {
    assert.equal(
      canFinalizeQualification({ eligibleImportedLeads: 57 }),
      false,
    );
    assert.equal(canFinalizeQualification({ eligibleImportedLeads: 1 }), false);
    assert.equal(canFinalizeQualification({ eligibleImportedLeads: 0 }), true);

    const message = qualificationCompletionError(57);
    assert.match(message, /57/);
    assert.match(message, /[Rr]e-run/);
    assert.doesNotMatch(message, /sql|constraint|index|stack/i);
  });

  it("completes only after AI errors terminalize their leads", () => {
    // The observed run: 210 accepted leads, 147 companies (107 scored,
    // 40 AI errors). The 40 failed companies held 57 leads that stayed
    // imported, so the run finished "completed" at 100% with work left.
    const leads: LeadQualificationProgress[] = [
      ...Array.from({ length: 153 }, () => ({
        status: "qualified",
        companyKey: "scored",
      })),
      ...Array.from({ length: 57 }, () => ({
        status: "imported",
        companyKey: "failed",
      })),
    ];

    const eligibleBefore = leads.filter(isEligibleImportedLead).length;
    assert.equal(eligibleBefore, 57);
    assert.equal(
      canFinalizeQualification({ eligibleImportedLeads: eligibleBefore }),
      false,
    );

    // AI errors are terminal for the run: the company row is `error` and its
    // leads become `error` too, so they are visible and a re-run retries them.
    for (const lead of leads) {
      if (lead.companyKey === "failed") lead.status = "error";
    }
    const eligibleAfter = leads.filter(isEligibleImportedLead).length;
    assert.equal(eligibleAfter, 0);
    assert.equal(
      canFinalizeQualification({ eligibleImportedLeads: eligibleAfter }),
      true,
    );
  });
});
