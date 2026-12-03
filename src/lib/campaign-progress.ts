/**
 * Campaign progress helpers shared by the progress, qualify, and tick routes.
 * Pure so the weighting rules can be unit tested.
 */

export interface ProgressCampaign {
  id: string;
  name: string;
  status: string;
  stage: string;
  totalImported: number;
  afterCleaning: number;
  companiesScored: number;
  companyFit: number;
  companyNoFit: number;
  titlesScored: number;
  titleFit: number;
  titleNoFit: number;
  personalEmailDropped: number;
  domainMismatchDropped: number;
  aiErrors: number;
  finalQualified: number;
  lastError: string | null;
  startedAt: Date | null;
  completedAt: Date | null;
  promptsDirty: boolean;
  llmModelUsed: string | null;
}

const STAGE_BASE: Record<string, number> = {
  import: 2,
  clean: 10,
  company_fit: 20,
  title_fit: 55,
  post_fit: 80,
  finalize: 95,
  done: 100,
};

export function computeCampaignProgress(campaign: ProgressCampaign): number {
  if (campaign.status === "completed" || campaign.stage === "done") return 100;
  if (campaign.status === "failed") return 0;

  const base = STAGE_BASE[campaign.stage] ?? 0;

  if (campaign.stage === "post_fit" && campaign.afterCleaning > 0) {
    const resolved =
      campaign.finalQualified +
      campaign.personalEmailDropped +
      campaign.domainMismatchDropped;
    return Math.min(
      95,
      base + Math.min(15, (resolved / campaign.afterCleaning) * 15),
    );
  }

  return Math.min(100, base);
}

export interface CampaignProgressPayload {
  id: string;
  name: string;
  status: string;
  stage: string;
  progress: number;
  stats: {
    totalImported: number;
    afterCleaning: number;
    companiesScored: number;
    companyFit: number;
    companyNoFit: number;
    titlesScored: number;
    titleFit: number;
    titleNoFit: number;
    personalEmailDropped: number;
    domainMismatchDropped: number;
    aiErrors: number;
    finalQualified: number;
  };
  promptsDirty: boolean;
  llmModelUsed: string | null;
  lastError: string | null;
  startedAt: Date | null;
  completedAt: Date | null;
}

export function serializeCampaignProgress(
  campaign: ProgressCampaign,
): CampaignProgressPayload {
  return {
    id: campaign.id,
    name: campaign.name,
    status: campaign.status,
    stage: campaign.stage,
    progress: computeCampaignProgress(campaign),
    stats: {
      totalImported: campaign.totalImported,
      afterCleaning: campaign.afterCleaning,
      companiesScored: campaign.companiesScored,
      companyFit: campaign.companyFit,
      companyNoFit: campaign.companyNoFit,
      titlesScored: campaign.titlesScored,
      titleFit: campaign.titleFit,
      titleNoFit: campaign.titleNoFit,
      personalEmailDropped: campaign.personalEmailDropped,
      domainMismatchDropped: campaign.domainMismatchDropped,
      aiErrors: campaign.aiErrors,
      finalQualified: campaign.finalQualified,
    },
    promptsDirty: campaign.promptsDirty,
    llmModelUsed: campaign.llmModelUsed,
    lastError: campaign.lastError,
    startedAt: campaign.startedAt,
    completedAt: campaign.completedAt,
  };
}
