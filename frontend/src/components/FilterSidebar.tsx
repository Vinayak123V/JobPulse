"use client";

import { RotateCcw, Search, SlidersHorizontal } from "lucide-react";
import type { JobQueryFilters } from "@/lib/api";
import type { JobSource, JobStatus, WorkMode } from "@/lib/types";

interface FilterSidebarProps {
  filters: JobQueryFilters;
  onChange: (next: JobQueryFilters) => void;
  onReset: () => void;
}

export function FilterSidebar({ filters, onChange, onReset }: FilterSidebarProps) {
  return (
    <aside className="space-y-5 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-slate-900/90">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2 font-semibold text-slate-900 dark:text-white">
          <SlidersHorizontal className="h-4 w-4 text-blue-600" />
          Filters
        </div>
        <button
          type="button"
          onClick={onReset}
          className="inline-flex items-center gap-1 text-xs font-medium text-slate-500 hover:text-blue-600 dark:text-slate-400"
        >
          <RotateCcw className="h-3 w-3" />
          Reset
        </button>
      </div>

      {/* Keyword Search */}
      <div className="space-y-1.5">
        <label className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
          Keyword
        </label>
        <div className="relative">
          <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
          <input
            type="text"
            value={filters.q || ""}
            onChange={(e) => onChange({ ...filters, q: e.target.value, page: 1 })}
            placeholder="Role, company, skill..."
            className="w-full rounded-lg border border-slate-200 bg-slate-50 py-2 pl-9 pr-3 text-sm text-slate-900 outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-500/20 dark:border-slate-700 dark:bg-slate-950 dark:text-white"
          />
        </div>
      </div>

      {/* Source Platform */}
      <div className="space-y-1.5">
        <label className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
          Platform
        </label>
        <select
          value={filters.source || ""}
          onChange={(e) =>
            onChange({ ...filters, source: e.target.value as JobSource | "", page: 1 })
          }
          className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-900 outline-none focus:border-blue-500 dark:border-slate-700 dark:bg-slate-950 dark:text-white"
        >
          <option value="">All Platforms</option>
          <option value="linkedin">LinkedIn</option>
          <option value="indeed">Indeed</option>
          <option value="naukri">Naukri</option>
          <option value="remotive">Remotive</option>
          <option value="arbeitnow">Arbeitnow</option>
          <option value="himalayas">Himalayas</option>
          <option value="jobicy">Jobicy</option>
        </select>
      </div>

      {/* Minimum Match Score Slider */}
      <div className="space-y-2">
        <div className="flex items-center justify-between">
          <label className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
            Min Match Score
          </label>
          <span className="rounded-md bg-blue-50 px-2 py-0.5 text-xs font-bold text-blue-700 dark:bg-blue-950/60 dark:text-blue-300">
            {filters.min_score ?? 0}%+
          </span>
        </div>
        <input
          type="range"
          min={0}
          max={95}
          step={5}
          value={filters.min_score ?? 0}
          onChange={(e) =>
            onChange({ ...filters, min_score: Number(e.target.value), page: 1 })
          }
          className="w-full accent-blue-600"
        />
      </div>

      {/* Date Posted */}
      <div className="space-y-1.5">
        <label className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
          Date Posted
        </label>
        <select
          value={filters.days ?? ""}
          onChange={(e) =>
            onChange({
              ...filters,
              days: e.target.value ? Number(e.target.value) : "",
              page: 1,
            })
          }
          className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-900 outline-none focus:border-blue-500 dark:border-slate-700 dark:bg-slate-950 dark:text-white"
        >
          <option value="">Any time</option>
          <option value="1">Last 24 hours</option>
          <option value="7">Last 7 days</option>
          <option value="30">Last 30 days</option>
        </select>
      </div>

      {/* Work Mode */}
      <div className="space-y-1.5">
        <label className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
          Work Mode
        </label>
        <div className="grid grid-cols-2 gap-1.5">
          {[
            { label: "All", val: "" },
            { label: "Remote", val: "remote" },
            { label: "Hybrid", val: "hybrid" },
            { label: "On-site", val: "onsite" },
          ].map((opt) => {
            const active = (filters.work_mode || "") === opt.val;
            return (
              <button
                key={opt.label}
                type="button"
                onClick={() =>
                  onChange({ ...filters, work_mode: opt.val as WorkMode | "", page: 1 })
                }
                className={`rounded-lg border px-2.5 py-1.5 text-xs font-medium transition ${
                  active
                    ? "border-blue-600 bg-blue-600 text-white"
                    : "border-slate-200 text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
                }`}
              >
                {opt.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* Pipeline Status */}
      <div className="space-y-1.5">
        <label className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
          Status
        </label>
        <select
          value={filters.status || ""}
          onChange={(e) =>
            onChange({ ...filters, status: e.target.value as JobStatus | "", page: 1 })
          }
          className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-900 outline-none focus:border-blue-500 dark:border-slate-700 dark:bg-slate-950 dark:text-white"
        >
          <option value="">All Active</option>
          <option value="new">New Matches</option>
          <option value="saved">Saved Jobs</option>
          <option value="applied">Applied</option>
        </select>
      </div>
    </aside>
  );
}
