import { Sparkles } from "lucide-react";
import { notFound } from "next/navigation";

import { Alert } from "@/components/ui/alert";
import { EmptyState } from "@/components/ui/empty-state";
import { getCampaignById } from "@/server/db/queries/campaigns";

export const dynamic = "force-dynamic";

export const metadata = { title: "Prompts" };

function PromptCard({
  title,
  prompt,
}: {
  title: string;
  prompt: string | null;
}) {
  return (
    <section className="rounded-xl border border-border bg-surface p-5">
      <h2 className="text-sm font-semibold text-zinc-900">{title}</h2>
      {prompt ? (
        <pre className="mt-3 max-h-96 overflow-auto whitespace-pre-wrap rounded-lg bg-zinc-50 p-4 font-mono text-xs leading-relaxed text-zinc-800">
          {prompt}
        </pre>
      ) : (
        <p className="mt-2 text-sm text-muted">
          Not generated yet. This card will hold the editable prompt once ICP
          extraction is implemented.
        </p>
      )}
    </section>
  );
}

export default async function CampaignPromptsPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const campaign = await getCampaignById(id);
  if (!campaign) notFound();

  const hasPrompts = Boolean(campaign.companyPrompt || campaign.titlePrompt);

  return (
    <div className="space-y-4">
      <Alert tone="info" title="Prompt generation is not implemented yet">
        Phase 4 extracts the ICP text, generates company-fit and title-fit
        prompts, and enables editing and copy actions. This page only shows any
        prompts already stored on the campaign.
      </Alert>

      {hasPrompts ? (
        <div className="grid gap-4 lg:grid-cols-2">
          <PromptCard title="Company-fit prompt" prompt={campaign.companyPrompt} />
          <PromptCard title="Title-fit prompt" prompt={campaign.titlePrompt} />
        </div>
      ) : (
        <EmptyState
          icon={Sparkles}
          title="No prompts generated yet"
          description="Upload an ICP PDF on the Files tab, then generate prompts in Phase 4. Until then, no prompt text exists for this campaign."
        />
      )}

      {campaign.llmModelUsed || campaign.promptVersion ? (
        <p className="text-xs text-muted">
          {campaign.llmModelUsed
            ? `Model used for the current results: ${campaign.llmModelUsed}. `
            : ""}
          {campaign.promptVersion
            ? `Prompt version: ${campaign.promptVersion}.`
            : ""}
        </p>
      ) : null}
    </div>
  );
}
