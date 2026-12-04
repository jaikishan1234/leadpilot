/**
 * Completion invariants for qualification runs.
 *
 * A run may only be reported as completed once no lead that the company stage
 * can still classify is left in `imported`. Leads without a company key are
 * not eligible for company fit, so they can never be scored and must not keep
 * a run open forever.
 */

/** The subset of a lead that decides whether it still needs company fit. */
export interface LeadQualificationProgress {
  status: string;
  companyKey: string | null;
}

/** Whether a lead is still waiting for company fit and can be scored. */
export function isEligibleImportedLead(
  lead: LeadQualificationProgress,
): boolean {
  return (
    lead.status === "imported" &&
    typeof lead.companyKey === "string" &&
    lead.companyKey.trim().length > 0
  );
}

/**
 * Whether the run may be marked completed. `eligibleImportedLeads` is the
 * number of leads for which `isEligibleImportedLead` is true, counted from
 * the stored rows at finalize time.
 */
export function canFinalizeQualification(input: {
  eligibleImportedLeads: number;
}): boolean {
  return input.eligibleImportedLeads <= 0;
}

/** User-safe explanation for a run that cannot be finalized yet. */
export function qualificationCompletionError(
  eligibleImportedLeads: number,
): string {
  return (
    `Qualification cannot complete while ${eligibleImportedLeads} imported ` +
    "lead(s) still belong to a company the AI has not classified. " +
    "Re-run qualification to process them."
  );
}
