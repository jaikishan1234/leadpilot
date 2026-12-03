import { z } from "zod";

import { issueReasonEnum, leadStatusEnum } from "../../server/db/schema.ts";

/**
 * Zod schema for the lead `status` query parameter, derived from the
 * `leadStatusEnum` database enum. Invalid values are rejected before they can
 * reach a PostgreSQL enum filter.
 */
export const leadStatusSchema = z.enum(leadStatusEnum.enumValues);

export type LeadStatus = z.infer<typeof leadStatusSchema>;

/**
 * Zod schema for the issue `reason` query parameter, derived from the
 * `issueReasonEnum` database enum. Invalid values are rejected before they can
 * reach a PostgreSQL enum filter.
 */
export const issueReasonSchema = z.enum(issueReasonEnum.enumValues);

export type IssueReason = z.infer<typeof issueReasonSchema>;
