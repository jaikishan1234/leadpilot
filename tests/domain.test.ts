import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { matchEmailToCompany } from "../src/lib/domain.ts";

describe("Domain matching", () => {
  it("keeps an exact registrable domain match", () => {
    const result = matchEmailToCompany({
      email: "jane@acme.com",
      companyDomain: "acme.com",
      companyName: "Acme",
    });
    assert.equal(result.keep, true);
    assert.equal(result.reason, "exact_domain");
  });

  it("keeps a TLD variant with the same registrable label", () => {
    const result = matchEmailToCompany({
      email: "jane@acme.com",
      companyDomain: "acme.io",
      companyName: "Acme",
    });
    assert.equal(result.keep, true);
    assert.equal(result.reason, "tld_variant");
  });

  it("keeps a long common prefix between labels", () => {
    const result = matchEmailToCompany({
      email: "jane@certifiedpowersolutions.com",
      companyDomain: "certifiedpower.com",
      companyName: "Certified Power",
    });
    assert.equal(result.keep, true);
    assert.equal(result.reason, "common_prefix");
  });

  it("keeps a similar label", () => {
    const result = matchEmailToCompany({
      email: "jane@insource.com",
      companyDomain: "insourcess.com",
      companyName: "Insource",
    });
    assert.equal(result.keep, true);
    assert.ok(["common_prefix", "similar_label"].includes(result.reason));
  });

  it("keeps an email label that matches the company acronym", () => {
    const result = matchEmailToCompany({
      email: "jane@gstes.com",
      companyDomain: null,
      companyName: "Golden Star Technology",
    });
    assert.equal(result.keep, true);
    assert.equal(result.reason, "acronym");
  });

  it("keeps a significant company-name token inside the email label", () => {
    const result = matchEmailToCompany({
      email: "jane@santoniworldwide.com",
      companyDomain: null,
      companyName: "Santoni",
    });
    assert.equal(result.keep, true);
    assert.equal(result.reason, "name_token");
  });

  it("drops a clear mismatch", () => {
    const result = matchEmailToCompany({
      email: "lee@otherco.com",
      companyDomain: "acme.com",
      companyName: "Acme",
    });
    assert.equal(result.keep, false);
    assert.equal(result.reason, "mismatch");
  });

  it("drops a public mailbox domain", () => {
    const result = matchEmailToCompany({
      email: "jane@gmail.com",
      companyDomain: "acme.com",
      companyName: "Acme",
    });
    assert.equal(result.keep, false);
    assert.equal(result.reason, "personal_email");
  });

  it("keeps a public mailbox when the company itself uses that domain", () => {
    const result = matchEmailToCompany({
      email: "jamie@gmail.com",
      companyDomain: "gmail.com",
      companyName: "Gmail",
    });
    assert.equal(result.keep, true);
    assert.equal(result.reason, "exact_domain");
  });

  it("falls back to the name when the website is an aggregator", () => {
    const result = matchEmailToCompany({
      email: "jane@acme.com",
      companyDomain: "linkedin.com",
      companyName: "Acme",
    });
    assert.equal(result.keep, true);
    assert.equal(result.reason, "name_token");
  });

  it("marks an aggregator with an unrelated email as unverifiable", () => {
    const result = matchEmailToCompany({
      email: "jane@otherco.com",
      companyDomain: "linkedin.com",
      companyName: "Acme",
    });
    assert.equal(result.keep, false);
    assert.equal(result.reason, "unverifiable");
  });
});
