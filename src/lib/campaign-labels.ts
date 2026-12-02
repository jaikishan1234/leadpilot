export const CAMPAIGN_STAGES = [
  "import",
  "clean",
  "company_fit",
  "title_fit",
  "post_fit",
  "finalize",
  "done",
] as const;

export type CampaignStage = (typeof CAMPAIGN_STAGES)[number];

const STAGE_LABELS: Record<CampaignStage, string> = {
  import: "Import",
  clean: "Clean",
  company_fit: "Company fit",
  title_fit: "Title fit",
  post_fit: "Post-fit checks",
  finalize: "Finalize",
  done: "Done",
};

export function formatStage(stage: string): string {
  return STAGE_LABELS[stage as CampaignStage] ?? stage;
}
