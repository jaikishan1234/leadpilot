export default function CampaignsLoading() {
  return (
    <div className="animate-pulse">
      <div className="h-8 w-48 rounded-md bg-zinc-200" />
      <div className="mt-2 h-4 w-80 max-w-full rounded bg-zinc-200/70" />

      <div className="mt-8 overflow-hidden rounded-xl border border-border bg-surface">
        <div className="h-11 border-b border-border bg-zinc-50" />
        {Array.from({ length: 5 }).map((_, index) => (
          <div
            key={index}
            className="flex items-center gap-6 border-b border-border px-5 py-4 last:border-0"
          >
            <div className="h-4 w-48 rounded bg-zinc-200" />
            <div className="h-5 w-20 rounded-full bg-zinc-200/80" />
            <div className="ml-auto h-4 w-16 rounded bg-zinc-200/80" />
            <div className="h-4 w-16 rounded bg-zinc-200/80" />
            <div className="h-4 w-16 rounded bg-zinc-200/80" />
            <div className="h-4 w-20 rounded bg-zinc-200/80" />
          </div>
        ))}
      </div>
    </div>
  );
}
