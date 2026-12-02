import clsx from "clsx";
import {
  AlertTriangle,
  CheckCircle2,
  Info,
  XCircle,
  type LucideIcon,
} from "lucide-react";
import type { ReactNode } from "react";

export type AlertTone = "info" | "success" | "warning" | "error";

const TONE_STYLES: Record<
  AlertTone,
  { wrapper: string; icon: string; title: string; body: string }
> = {
  info: {
    wrapper: "border-blue-200 bg-blue-50",
    icon: "text-blue-600",
    title: "text-blue-900",
    body: "text-blue-800",
  },
  success: {
    wrapper: "border-emerald-200 bg-emerald-50",
    icon: "text-emerald-600",
    title: "text-emerald-900",
    body: "text-emerald-800",
  },
  warning: {
    wrapper: "border-amber-200 bg-amber-50",
    icon: "text-amber-600",
    title: "text-amber-900",
    body: "text-amber-800",
  },
  error: {
    wrapper: "border-red-200 bg-red-50",
    icon: "text-red-600",
    title: "text-red-900",
    body: "text-red-800",
  },
};

const TONE_ICONS: Record<AlertTone, LucideIcon> = {
  info: Info,
  success: CheckCircle2,
  warning: AlertTriangle,
  error: XCircle,
};

export function Alert({
  tone = "info",
  title,
  children,
  className,
  actions,
}: {
  tone?: AlertTone;
  title?: string;
  children?: ReactNode;
  className?: string;
  actions?: ReactNode;
}) {
  const styles = TONE_STYLES[tone];
  const Icon = TONE_ICONS[tone];

  return (
    <div
      role={tone === "error" || tone === "warning" ? "alert" : "status"}
      className={clsx(
        "flex items-start gap-3 rounded-xl border px-4 py-3.5 text-sm",
        styles.wrapper,
        className,
      )}
    >
      <Icon className={clsx("mt-0.5 size-4 shrink-0", styles.icon)} aria-hidden />
      <div className="min-w-0 flex-1">
        {title ? (
          <p className={clsx("font-medium", styles.title)}>{title}</p>
        ) : null}
        {children ? (
          <div className={clsx(title ? "mt-1" : "", styles.body)}>
            {children}
          </div>
        ) : null}
      </div>
      {actions ? <div className="shrink-0">{actions}</div> : null}
    </div>
  );
}
