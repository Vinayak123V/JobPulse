import type { JobSource } from "@/lib/types";

const PLATFORM_STYLES: Record<JobSource, { label: string; classes: string }> = {
  linkedin: {
    label: "LinkedIn",
    classes:
      "bg-sky-50 text-sky-700 border-sky-200 dark:bg-sky-950/60 dark:text-sky-300 dark:border-sky-800",
  },
  indeed: {
    label: "Indeed",
    classes:
      "bg-indigo-50 text-indigo-700 border-indigo-200 dark:bg-indigo-950/60 dark:text-indigo-300 dark:border-indigo-800",
  },
  naukri: {
    label: "Naukri",
    classes:
      "bg-teal-50 text-teal-700 border-teal-200 dark:bg-teal-950/60 dark:text-teal-300 dark:border-teal-800",
  },
  remotive: {
    label: "Remotive",
    classes:
      "bg-violet-50 text-violet-700 border-violet-200 dark:bg-violet-950/60 dark:text-violet-300 dark:border-violet-800",
  },
  arbeitnow: {
    label: "Arbeitnow",
    classes:
      "bg-amber-50 text-amber-700 border-amber-200 dark:bg-amber-950/60 dark:text-amber-300 dark:border-amber-800",
  },
  himalayas: {
    label: "Himalayas",
    classes:
      "bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/60 dark:text-emerald-300 dark:border-emerald-800",
  },
  jobicy: {
    label: "Jobicy",
    classes:
      "bg-rose-50 text-rose-700 border-rose-200 dark:bg-rose-950/60 dark:text-rose-300 dark:border-rose-800",
  },
};

export function PlatformBadge({
  source,
  alsoSeenOn,
}: {
  source: JobSource;
  alsoSeenOn?: string[];
}) {
  const style = PLATFORM_STYLES[source] || PLATFORM_STYLES.linkedin;
  const extraCount = alsoSeenOn && alsoSeenOn.length > 1 ? alsoSeenOn.length - 1 : 0;

  return (
    <span className="inline-flex items-center gap-1.5">
      <span
        className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-semibold ${style.classes}`}
      >
        {style.label}
      </span>
      {extraCount > 0 && (
        <span
          className="rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-600 dark:bg-slate-800 dark:text-slate-300"
          title={`Deduplicated across: ${alsoSeenOn?.join(", ")}`}
        >
          +{extraCount} platform{extraCount > 1 ? "s" : ""}
        </span>
      )}
    </span>
  );
}
