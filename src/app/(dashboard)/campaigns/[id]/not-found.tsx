import { SearchX } from "lucide-react";
import Link from "next/link";

import { EmptyState } from "@/components/ui/empty-state";
import { buttonClassName } from "@/components/ui/button";

export default function CampaignNotFound() {
  return (
    <EmptyState
      icon={SearchX}
      title="Campaign not found"
      description="This campaign does not exist or was deleted. Check the URL, or return to the campaign list."
      action={
        <Link href="/campaigns" className={buttonClassName()}>
          Back to campaigns
        </Link>
      }
    />
  );
}
