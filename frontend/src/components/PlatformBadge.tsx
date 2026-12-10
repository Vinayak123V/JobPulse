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
