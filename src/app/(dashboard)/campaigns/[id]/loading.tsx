export default function CampaignDetailLoading() {
  return (
    <div className="animate-pulse">
      <div className="h-4 w-28 rounded bg-zinc-200/80" />
      <div className="mt-5 flex items-center justify-between gap-4">
        <div>
          <div className="h-8 w-72 max-w-full rounded-md bg-zinc-200" />
          <div className="mt-2 h-4 w-64 rounded bg-zinc-200/70" />
        </div>
        <div className="h-8 w-32 rounded-lg bg-zinc-200/80" />
      </div>

      <div className="mt-5 flex gap-4 border-b border-border pb-3">
        {Array.from({ length: 4 }).map((_, index) => (
          <div key={index} className="h-4 w-20 rounded bg-zinc-200/80" />
        ))}
      </div>

      <div className="mt-6 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {Array.from({ length: 8 }).map((_, index) => (
          <div
            key={index}
            className="rounded-xl border border-border bg-surface p-4"
          >
            <div className="h-3 w-24 rounded bg-zinc-200/80" />
            <div className="mt-3 h-7 w-16 rounded bg-zinc-200" />
          </div>
        ))}
      </div>
    </div>
  );
}
