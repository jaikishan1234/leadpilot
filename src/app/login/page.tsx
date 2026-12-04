import { Radar, ShieldCheck } from "lucide-react";

import { safeNextPath } from "@/lib/auth/routes.ts";
import { getAuthConfig } from "@/lib/env.ts";

import { LoginForm } from "./login-form";

export const dynamic = "force-dynamic";

export const metadata = { title: "Sign in" };

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ next?: string | string[] }>;
}) {
  const params = await searchParams;
  const rawNext = Array.isArray(params.next) ? params.next[0] : params.next;
  const next = safeNextPath(rawNext);
  const configured = getAuthConfig() !== null;

  return (
    <main className="grid min-h-dvh place-items-center bg-zinc-50 px-4 py-10">
      <div className="w-full max-w-sm">
        <div className="mb-6 flex items-center justify-center gap-2.5">
          <span className="grid size-9 place-items-center rounded-lg bg-zinc-900 text-white">
            <Radar className="size-4" aria-hidden />
          </span>
          <span className="text-base font-semibold tracking-tight">
            LeadPilot
          </span>
        </div>

        <div className="rounded-xl border border-border bg-surface p-6 shadow-sm">
          <div className="mb-5">
            <h1 className="text-lg font-semibold tracking-tight text-zinc-900">
              Sign in
            </h1>
            <p className="mt-1 text-sm text-muted">
              This deployment is protected by a single administrator password.
            </p>
          </div>

          {!configured ? (
            <div className="mb-4 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2.5 text-xs text-amber-900">
              <p className="font-medium">Authentication is not configured.</p>
              <p className="mt-1">
                Set <code className="font-mono">ADMIN_PASSWORD</code> (12+
                characters) and <code className="font-mono">SESSION_SECRET</code>{" "}
                (32+ characters), then restart the app.
              </p>
            </div>
          ) : null}

          <LoginForm next={next} configured={configured} />
        </div>

        <p className="mt-4 flex items-center justify-center gap-1.5 text-xs text-muted">
          <ShieldCheck className="size-3.5" aria-hidden />
          Single-owner access. Not multi-user isolation.
        </p>
      </div>
    </main>
  );
}
