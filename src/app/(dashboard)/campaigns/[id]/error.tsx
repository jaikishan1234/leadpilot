"use client";

import Link from "next/link";

import { buttonClassName } from "@/components/ui/button";

export default function CampaignError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <div className="rounded-xl border border-red-200 bg-red-50 p-6 sm:p-8">
      <h1 className="text-base font-semibold text-red-900">
        Something went wrong loading this campaign
      </h1>
      <p className="mt-1 max-w-2xl text-sm text-red-800">
        The campaign could not be loaded. Check the database connection and try
        again. If the problem continues, use the digest below when reporting it.
      </p>

      {error.digest ? (
        <p className="mt-3 font-mono text-xs text-red-900">
          Digest: {error.digest}
        </p>
      ) : null}

      <div className="mt-5 flex flex-wrap gap-2">
        <button
          type="button"
          onClick={reset}
          className={buttonClassName({ variant: "secondary" })}
        >
          Try again
        </button>
        <Link href="/campaigns" className={buttonClassName({ variant: "ghost" })}>
          Back to campaigns
        </Link>
      </div>
    </div>
  );
}
