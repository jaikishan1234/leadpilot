import clsx from "clsx";
import type { LucideIcon } from "lucide-react";
import type { ReactNode } from "react";

export function EmptyState({
  icon: Icon,
  title,
  description,
  action,
  className,
}: {
  icon?: LucideIcon;
  title: string;
  description: string;
  action?: ReactNode;
  className?: string;
}) {
  return (
    <div
      className={clsx(
        "rounded-xl border border-dashed border-zinc-300 bg-surface px-6 py-16 text-center",
        className,
      )}
    >
      {Icon ? (
        <span className="mx-auto grid size-12 place-items-center rounded-full bg-zinc-100 text-zinc-500">
          <Icon className="size-5" aria-hidden />
        </span>
      ) : null}
      <h2 className="mt-4 text-base font-semibold text-zinc-900">{title}</h2>
      <p className="mx-auto mt-1 max-w-md text-sm text-muted">{description}</p>
      {action ? <div className="mt-5 flex justify-center">{action}</div> : null}
    </div>
  );
}
