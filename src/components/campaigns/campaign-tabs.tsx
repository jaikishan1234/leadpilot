"use client";

import clsx from "clsx";
import Link from "next/link";
import { usePathname } from "next/navigation";

export function CampaignTabs({ campaignId }: { campaignId: string }) {
  const pathname = usePathname();
  const base = `/campaigns/${campaignId}`;

  const tabs = [
    { href: base, label: "Overview", exact: true },
    { href: `${base}/prompts`, label: "Prompts", exact: false },
    { href: `${base}/files`, label: "Files", exact: false },
    { href: `${base}/leads`, label: "Leads", exact: false },
  ];

  return (
    <div className="-mx-1 overflow-x-auto border-b border-border">
      <nav aria-label="Campaign sections" className="flex min-w-max gap-1 px-1">
        {tabs.map((tab) => {
          const active = tab.exact
            ? pathname === tab.href
            : pathname === tab.href || pathname.startsWith(`${tab.href}/`);

          return (
            <Link
              key={tab.href}
              href={tab.href}
              aria-current={active ? "page" : undefined}
              className={clsx(
                "-mb-px border-b-2 px-3 py-2.5 text-sm font-medium transition-colors",
                active
                  ? "border-zinc-900 text-zinc-900"
                  : "border-transparent text-muted hover:border-zinc-300 hover:text-zinc-900",
              )}
            >
              {tab.label}
            </Link>
          );
        })}
      </nav>
    </div>
  );
}
