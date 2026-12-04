import { ArrowLeft, Info, ShieldCheck } from "lucide-react";
import Link from "next/link";

import { CreateCampaignForm } from "@/components/campaigns/create-campaign-form";
import { DatabaseSetupNotice } from "@/components/campaigns/database-setup-notice";
import { PageHeader } from "@/components/layout/page-header";
import { Alert } from "@/components/ui/alert";
import { isDatabaseConfigured } from "@/lib/env";
import { requirePageSession } from "@/server/auth/session";
import { getStorageMode } from "@/server/storage";
import { getMaxFileBytes } from "@/server/validation/campaign";

export const dynamic = "force-dynamic";

export const metadata = { title: "Create campaign" };

export default async function NewCampaignPage() {
  await requirePageSession();

  if (!isDatabaseConfigured()) {
    return (
      <>
        <PageHeader
          title="Create campaign"
          description="Name the campaign and upload its lead list and ICP."
        />
        <DatabaseSetupNotice />
      </>
    );
  }

  const storageMode = getStorageMode();
  const limits = {
    csv: getMaxFileBytes("csv"),
    icp: getMaxFileBytes("icp"),
  };

  return (
    <>
      <Link
        href="/campaigns"
        className="mb-4 inline-flex items-center gap-1.5 text-sm text-muted hover:text-zinc-900"
      >
        <ArrowLeft className="size-3.5" aria-hidden />
        All campaigns
      </Link>

      <PageHeader
        title="Create campaign"
        description="Name the campaign, then add the leads CSV and the ICP PDF. Both files are required."
      />

      {storageMode === "unconfigured" ? (
        <Alert
          tone="warning"
          title="File storage is not configured"
          className="mb-6"
        >
          Production uploads need a Vercel Blob store. Add{" "}
          <code className="rounded bg-white/60 px-1 py-0.5 font-mono text-[0.8em]">
            BLOB_READ_WRITE_TOKEN
          </code>{" "}
          to the environment and reload this page.
        </Alert>
      ) : null}

      {storageMode === "local" ? (
        <Alert tone="info" title="Using local development storage" className="mb-6">
          No Blob token is configured. Files will be written to{" "}
          <code className="rounded bg-white/60 px-1 py-0.5 font-mono text-[0.8em]">
            .data/uploads
          </code>{" "}
          on this machine. Production always uses Vercel Blob.
        </Alert>
      ) : null}

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_320px]">
        <CreateCampaignForm storageMode={storageMode} limits={limits} />

        <aside className="space-y-4">
          <div className="rounded-xl border border-border bg-surface p-5">
            <h2 className="text-sm font-semibold text-zinc-900">
              What happens next
            </h2>
            <ol className="mt-3 space-y-3 text-sm text-muted">
              <li className="flex gap-2.5">
                <span className="grid size-5 shrink-0 place-items-center rounded-full bg-zinc-100 text-[11px] font-semibold text-zinc-700">
                  1
                </span>
                <span>A draft campaign is created immediately.</span>
              </li>
              <li className="flex gap-2.5">
                <span className="grid size-5 shrink-0 place-items-center rounded-full bg-zinc-100 text-[11px] font-semibold text-zinc-700">
                  2
                </span>
                <span>
                  The CSV and PDF upload directly to storage with progress.
                </span>
              </li>
              <li className="flex gap-2.5">
                <span className="grid size-5 shrink-0 place-items-center rounded-full bg-zinc-100 text-[11px] font-semibold text-zinc-700">
                  3
                </span>
                <span>
                  The server verifies each file&apos;s scope, size, type, and
                  signature before attaching it.
                </span>
              </li>
              <li className="flex gap-2.5">
                <span className="grid size-5 shrink-0 place-items-center rounded-full bg-zinc-100 text-[11px] font-semibold text-zinc-700">
                  4
                </span>
                <span>
                  CSV preprocessing and AI qualification arrive in later phases.
                </span>
              </li>
            </ol>
          </div>

          <div className="rounded-xl border border-border bg-surface p-5">
            <h2 className="flex items-center gap-2 text-sm font-semibold text-zinc-900">
              <ShieldCheck className="size-4 text-zinc-500" aria-hidden />
              File handling
            </h2>
            <p className="mt-2 text-xs leading-relaxed text-muted">
              Uploads are capped at 100 MB for CSV and 10 MB for PDF by default.
              The server inspects the first 8 KB of every file to reject
              mislabeled binaries. This is not a virus scan.
            </p>
            <p className="mt-3 flex items-start gap-1.5 text-xs leading-relaxed text-muted">
              <Info className="mt-0.5 size-3.5 shrink-0" aria-hidden />
              <span>
                This app has no authentication. In production, uploaded files
                are public to anyone with the link. Do not upload sensitive
                data.
              </span>
            </p>
          </div>
        </aside>
      </div>
    </>
  );
}
