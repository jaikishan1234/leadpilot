import { Sparkles } from "lucide-react";
import { notFound } from "next/navigation";

import { PromptEditor } from "@/components/campaigns/prompt-editor";
import { Alert } from "@/components/ui/alert";
import { EmptyState } from "@/components/ui/empty-state";
import { requirePageSession } from "@/server/auth/session";
import { getCampaignWithFiles } from "@/server/db/queries/files";

export const dynamic = "force-dynamic";

export const metadata = { title: "Prompts" };

export default async function CampaignPromptsPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  await requirePageSession();

  const { id } = await params;
  const result = await getCampaignWithFiles(id);
  if (!result) notFound();

  const { campaign, files } = result;
  const icp = files.find((file) => file.kind === "icp");
  const hasPrompts = Boolean(campaign.companyPrompt || campaign.titlePrompt);

  if (!icp) {
    return (
      <EmptyState
        icon={Sparkles}
        title="Upload the ICP PDF first"
        description="The company-fit and title-fit prompts are generated from the structured ICP. Upload the ICP PDF on the Files tab, then return here to extract it."
      />
    );
  }

  return (
    <div className="space-y-4">
      {campaign.promptsDirty ? (
        <Alert tone="warning" title="Prompts changed since the last run">
          The current results were produced by an earlier prompt version.
          Re-run qualification from the Overview tab to apply these edits.
        </Alert>
      ) : null}

      {!hasPrompts ? (
        <Alert tone="info" title="ICP PDF ready">
          Click Extract ICP &amp; fill prompts to parse the PDF and generate the
          editable prompt bodies. The PDF text stays stored with the campaign so
          you can reset to the generated prompts at any time.
        </Alert>
      ) : null}

      <PromptEditor
        key={`${campaign.promptVersion}-${campaign.promptHash ?? "none"}`}
        campaignId={campaign.id}
        companyPrompt={campaign.companyPrompt}
        titlePrompt={campaign.titlePrompt}
        warnings={campaign.icpWarnings}
      />

      <p className="text-xs text-muted">
        {campaign.llmModelUsed
          ? `Model used for the current results: ${campaign.llmModelUsed}. `
          : null}
        Prompt version: {campaign.promptVersion}.
        {campaign.promptHashUsed
          ? ` Results were produced with prompt hash ${campaign.promptHashUsed.slice(0, 12)}…`
          : ""}
      </p>
    </div>
  );
}
