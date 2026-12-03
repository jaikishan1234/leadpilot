import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { cleanCompanyName, cleanPersonName } from "../src/lib/import/clean.ts";

describe("Person name cleaning", () => {
  it("keeps an ordinary full name", () => {
    const cleaned = cleanPersonName({ fullName: "Jane Smith" });
    assert.deepEqual(cleaned, {
      fullName: "Jane Smith",
      firstName: "Jane",
      lastName: "Smith",
    });
  });

  it("removes a leading honorific and keeps the first remaining word", () => {
    const cleaned = cleanPersonName({ fullName: "Dr. Jane Smith" });
    assert.equal(cleaned?.fullName, "Jane");
  });

  it("removes emoji and keeps the first remaining word", () => {
    const cleaned = cleanPersonName({ fullName: "🚀 Jane Smith" });
    assert.equal(cleaned?.fullName, "Jane");
  });

  it("does not blank a name that is only punctuation", () => {
    assert.equal(cleanPersonName({ fullName: "---" }), null);
  });

  it("falls back to first and last name", () => {
    const cleaned = cleanPersonName({
      fullName: null,
      firstName: "Jane",
      lastName: "Smith",
    });
    assert.equal(cleaned?.fullName, "Jane Smith");
  });
});

describe("Company name cleaning", () => {
  it("strips a legal suffix", () => {
    assert.equal(cleanCompanyName("Acme Inc."), "Acme");
    assert.equal(cleanCompanyName("Acme, LLC"), "Acme");
  });

  it("resolves an acronym parenthetical to the full name", () => {
    assert.equal(
      cleanCompanyName("GST (Golden Star Technology)"),
      "Golden Star Technology",
    );
  });

  it("drops a marketing headline after a separator", () => {
    assert.equal(cleanCompanyName("Rocket | The best CRM"), "Rocket");
    assert.equal(cleanCompanyName("Acme - Powered by Scale"), "Acme");
  });

  it("removes a provenance clause", () => {
    assert.equal(cleanCompanyName("Acme, from the makers of X"), "Acme");
  });

  it("removes trademark symbols", () => {
    assert.equal(cleanCompanyName("Roister Core™"), "Roister Core");
  });

  it("keeps an unknown name rather than blanking it", () => {
    assert.equal(cleanCompanyName("Acme"), "Acme");
  });
});
