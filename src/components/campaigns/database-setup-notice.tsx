import { Database, Info } from "lucide-react";

export function DatabaseSetupNotice() {
  return (
    <div className="rounded-xl border border-border bg-surface p-6 sm:p-8">
      <div className="flex items-start gap-4">
        <span className="grid size-10 shrink-0 place-items-center rounded-lg bg-zinc-100 text-zinc-700">
          <Database className="size-5" aria-hidden />
        </span>
        <div className="min-w-0">
          <h2 className="text-base font-semibold text-zinc-900">
            Connect your database
          </h2>
          <p className="mt-1 max-w-2xl text-sm text-muted">
            LeadPilot stores campaigns, leads, and processing state in Neon
            PostgreSQL. Add your connection strings, run the migration, then
            reload this page.
          </p>

          <ol className="mt-5 space-y-4 text-sm">
            <li>
              <p className="font-medium text-zinc-900">
                1. Create the env file
              </p>
              <pre className="mt-1.5 overflow-x-auto rounded-lg bg-zinc-950 px-3.5 py-2.5 font-mono text-xs text-zinc-100">
                <code>cp .env.example .env.local</code>
              </pre>
            </li>
            <li>
              <p className="font-medium text-zinc-900">
                2. Set the Neon connection strings
              </p>
              <p className="mt-1 text-muted">
                Use the pooled string for{" "}
                <code className="rounded bg-zinc-100 px-1 py-0.5 font-mono text-[0.8em]">
                  DATABASE_URL
                </code>{" "}
                and the direct string for{" "}
                <code className="rounded bg-zinc-100 px-1 py-0.5 font-mono text-[0.8em]">
                  DATABASE_URL_UNPOOLED
                </code>
                .
              </p>
            </li>
            <li>
              <p className="font-medium text-zinc-900">3. Run migrations</p>
              <pre className="mt-1.5 overflow-x-auto rounded-lg bg-zinc-950 px-3.5 py-2.5 font-mono text-xs text-zinc-100">
                <code>npm run db:migrate</code>
              </pre>
            </li>
            <li>
              <p className="font-medium text-zinc-900">4. Restart the server</p>
              <pre className="mt-1.5 overflow-x-auto rounded-lg bg-zinc-950 px-3.5 py-2.5 font-mono text-xs text-zinc-100">
                <code>npm run dev</code>
              </pre>
            </li>
          </ol>

          <p className="mt-5 flex items-start gap-2 rounded-lg bg-zinc-50 px-3 py-2.5 text-xs text-muted">
            <Info className="mt-0.5 size-3.5 shrink-0" aria-hidden />
            <span>
              <code className="font-mono">.env.local</code> is git-ignored. Only
              the placeholder file{" "}
              <code className="font-mono">.env.example</code> is committed.
            </span>
          </p>
        </div>
      </div>
    </div>
  );
}
