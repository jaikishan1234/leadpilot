import clsx from "clsx";

export type ButtonVariant = "primary" | "secondary" | "danger" | "ghost";
export type ButtonSize = "sm" | "md";

export function buttonClassName({
  variant = "primary",
  size = "md",
  className,
}: {
  variant?: ButtonVariant;
  size?: ButtonSize;
  className?: string;
} = {}): string {
  return clsx(
    "inline-flex items-center justify-center gap-2 rounded-lg font-medium transition-colors",
    "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-zinc-900/20 focus-visible:ring-offset-2",
    "disabled:cursor-not-allowed disabled:opacity-60",
    size === "sm" ? "px-2.5 py-1.5 text-xs" : "px-3.5 py-2 text-sm",
    variant === "primary" && "bg-zinc-900 text-white hover:bg-zinc-800",
    variant === "secondary" &&
      "border border-border bg-surface text-zinc-700 hover:bg-zinc-50",
    variant === "danger" && "bg-red-600 text-white hover:bg-red-700",
    variant === "ghost" &&
      "text-zinc-600 hover:bg-zinc-100 hover:text-zinc-900",
    className,
  );
}
