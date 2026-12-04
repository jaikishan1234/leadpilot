"use client";

import clsx from "clsx";
import { LogOut, Megaphone, Radar, Settings } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";

import { logoutAction } from "@/app/login/actions";

const NAV_ITEMS = [
  { href: "/campaigns", label: "Campaigns", icon: Megaphone },
  { href: "/settings", label: "Settings", icon: Settings },
] as const;

function isActive(pathname: string, href: string): boolean {
  return pathname === href || pathname.startsWith(`${href}/`);
}

export function Sidebar() {
  const pathname = usePathname();

  return (
    <aside className="sticky top-0 hidden h-dvh w-60 shrink-0 flex-col border-r border-border bg-surface md:flex">
      <div className="flex h-16 items-center gap-2.5 border-b border-border px-5">
        <span className="grid size-8 place-items-center rounded-lg bg-zinc-900 text-white">
          <Radar className="size-4" aria-hidden />
        </span>
        <span className="text-sm font-semibold tracking-tight">LeadPilot</span>
      </div>

      <nav className="flex flex-1 flex-col gap-1 p-3" aria-label="Main">
        {NAV_ITEMS.map(({ href, label, icon: Icon }) => {
          const active = isActive(pathname, href);
          return (
            <Link
              key={href}
              href={href}
              aria-current={active ? "page" : undefined}
              className={clsx(
                "flex items-center gap-2.5 rounded-lg px-3 py-2 text-sm font-medium transition-colors",
                active
                  ? "bg-zinc-100 text-zinc-900"
                  : "text-zinc-600 hover:bg-zinc-50 hover:text-zinc-900",
              )}
            >
              <Icon className="size-4" aria-hidden />
              {label}
            </Link>
          );
        })}
      </nav>

      <form action={logoutAction} className="border-t border-border p-3">
        <button
          type="submit"
          className="flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-sm font-medium text-zinc-600 transition-colors hover:bg-zinc-50 hover:text-zinc-900"
        >
          <LogOut className="size-4" aria-hidden />
          Sign out
        </button>
      </form>

      <div className="border-t border-border px-5 py-4 text-xs text-muted">
        LeadPilot v0.1
      </div>
    </aside>
  );
}

export function MobileNav() {
  const pathname = usePathname();

  return (
    <header className="flex h-14 items-center justify-between border-b border-border bg-surface px-4 md:hidden">
      <Link href="/campaigns" className="flex items-center gap-2">
        <span className="grid size-7 place-items-center rounded-md bg-zinc-900 text-white">
          <Radar className="size-3.5" aria-hidden />
        </span>
        <span className="text-sm font-semibold tracking-tight">LeadPilot</span>
      </Link>

      <div className="flex items-center gap-1">
        <nav className="flex items-center gap-1" aria-label="Main">
          {NAV_ITEMS.map(({ href, label, icon: Icon }) => {
            const active = isActive(pathname, href);
            return (
              <Link
                key={href}
                href={href}
                aria-current={active ? "page" : undefined}
                className={clsx(
                  "flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-xs font-medium",
                  active
                    ? "bg-zinc-100 text-zinc-900"
                    : "text-zinc-600 hover:bg-zinc-50",
                )}
              >
                <Icon className="size-3.5" aria-hidden />
                {label}
              </Link>
            );
          })}
        </nav>

        <form action={logoutAction}>
          <button
            type="submit"
            aria-label="Sign out"
            className="flex items-center rounded-md px-2.5 py-1.5 text-zinc-600 hover:bg-zinc-50 hover:text-zinc-900"
          >
            <LogOut className="size-3.5" aria-hidden />
          </button>
        </form>
      </div>
    </header>
  );
}
