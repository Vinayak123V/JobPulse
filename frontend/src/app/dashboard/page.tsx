"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  Bell,
  Briefcase,
  FileUp,
  Globe,
  Loader2,
  RefreshCw,
  Sparkles,
} from "lucide-react";
import { useAuth } from "@/components/AuthProvider";
import { FilterSidebar } from "@/components/FilterSidebar";
import { JobCard } from "@/components/JobCard";
import { api, type JobQueryFilters } from "@/lib/api";
import type { JobFeedResponse, JobStatus } from "@/lib/types";

const DEFAULT_FILTERS: JobQueryFilters = {
  source: "",
  min_score: 0,
  days: "",
  work_mode: "",
  status: "",
  q: "",
  page: 1,
  page_size: 20,
};

export default function DashboardPage() {
  const router = useRouter();
  const { user, loading: authLoading } = useAuth();

  const [filters, setFilters] = useState<JobQueryFilters>(DEFAULT_FILTERS);
  const [feed, setFeed] = useState<JobFeedResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [banner, setBanner] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const loadFeed = useCallback(async () => {
    setError(null);
    setLoading(true);
    try {
      const data = await api.jobs.list(filters);
      setFeed(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load job feed.");
    } finally {
      setLoading(false);
    }
  }, [filters]);

  useEffect(() => {
    if (!authLoading && !user) {
      router.replace("/login");
      return;
    }
    if (user) {
      loadFeed();
    }
  }, [user, authLoading, router, loadFeed]);

  const handleRefreshJobs = async () => {
    setRefreshing(true);
    setBanner(null);
    setError(null);
    try {
      const res = await api.jobs.refresh();
      setBanner(
        `Fetched ${res.fetched_count} listings across LinkedIn, Indeed & Naukri • ` +
          `${res.new_jobs_inserted} new • ${res.deduplicated_count} duplicates merged.`
      );
      await loadFeed();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to refresh jobs.");
    } finally {
      setRefreshing(false);
    }
  };

  const handleStatusChange = async (jobId: string, nextStatus: JobStatus) => {
    try {
      await api.jobs.updateStatus(jobId, nextStatus);
      setFeed((prev) => {
        if (!prev) return prev;
        const updatedItems =
          nextStatus === "dismissed"
            ? prev.items.filter((j) => j.id !== jobId)
            : prev.items.map((j) => (j.id === jobId ? { ...j, status: nextStatus } : j));
        return { ...prev, items: updatedItems };
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to update job status.");
    }
  };

  if (authLoading || !user) {
    return (
      <div className="flex items-center justify-center py-24">
        <Loader2 className="h-7 w-7 animate-spin text-blue-600" />
      </div>
    );
  }

  const stats = feed?.stats;

  return (
    <div className="mx-auto max-w-7xl space-y-6 px-4 py-8 sm:px-6 lg:px-8">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900 dark:text-white">
            Matched Job Feed
          </h1>
          <p className="text-sm text-slate-500 dark:text-slate-400">
            Ranked by semantic resume similarity (60%) and skill overlap (40%)
          </p>
        </div>
        <div className="flex items-center gap-3">
          <Link
            href="/resume"
            className="inline-flex items-center gap-2 rounded-xl border border-slate-200 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
          >
            <FileUp className="h-4 w-4" />
            Update Resume
          </Link>
          <button
            type="button"
            onClick={handleRefreshJobs}
            disabled={refreshing}
            className="inline-flex items-center gap-2 rounded-xl bg-blue-600 px-4 py-2 text-sm font-semibold text-white shadow-sm transition hover:bg-blue-700 disabled:opacity-60"
          >
            <RefreshCw className={`h-4 w-4 ${refreshing ? "animate-spin" : ""}`} />
            {refreshing ? "Fetching Jobs..." : "Fetch Fresh Jobs"}
          </button>
        </div>
      </div>

      {/* Top Stats Bar */}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard
          icon={Briefcase}
          label="Total Matched Jobs"
          value={String(stats?.total_matched_jobs ?? 0)}
          accent="text-blue-600 bg-blue-50 dark:bg-blue-950/60 dark:text-blue-400"
        />
        <StatCard
          icon={Sparkles}
          label="New Today (24h)"
          value={String(stats?.new_today ?? 0)}
          accent="text-emerald-600 bg-emerald-50 dark:bg-emerald-950/60 dark:text-emerald-400"
        />
        <StatCard
          icon={Globe}
          label="Platforms Monitored"
          value={`${stats?.platforms_monitored?.length ?? 7} Job Boards`}
          accent="text-indigo-600 bg-indigo-50 dark:bg-indigo-950/60 dark:text-indigo-400"
        />
        <StatCard
          icon={Bell}
          label="Alert Status"
          value={stats?.alert_status ?? "Active"}
          accent="text-amber-600 bg-amber-50 dark:bg-amber-950/60 dark:text-amber-400"
        />
      </div>

      {banner && (
        <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800 dark:border-emerald-900 dark:bg-emerald-950/50 dark:text-emerald-300">
          {banner}
        </div>
      )}
      {error && (
        <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700 dark:border-red-900 dark:bg-red-950/50 dark:text-red-300">
          {error}
        </div>
      )}

      {/* Main Content: Sidebar + Feed */}
      <div className="grid gap-6 lg:grid-cols-[280px_1fr]">
        <FilterSidebar
          filters={filters}
          onChange={setFilters}
          onReset={() => setFilters(DEFAULT_FILTERS)}
        />

        <div className="space-y-4">
          {loading ? (
            <div className="flex items-center justify-center rounded-2xl border border-slate-200 bg-white py-20 dark:border-slate-800 dark:bg-slate-900/70">
              <Loader2 className="h-6 w-6 animate-spin text-blue-600" />
            </div>
          ) : feed && feed.items.length > 0 ? (
            <>
              {feed.items.map((job) => (
                <JobCard
                  key={job.id}
                  job={job}
                  onStatusChange={handleStatusChange}
                />
              ))}

              {/* Pagination */}
              {feed.total > feed.page_size && (
                <div className="flex items-center justify-between pt-2 text-sm text-slate-600 dark:text-slate-400">
                  <span>
                    Showing page {feed.page} of{" "}
                    {Math.ceil(feed.total / feed.page_size)} ({feed.total} jobs)
                  </span>
                  <div className="flex gap-2">
                    <button
                      type="button"
                      disabled={feed.page <= 1}
                      onClick={() =>
                        setFilters((f) => ({ ...f, page: (f.page || 1) - 1 }))
                      }
                      className="rounded-lg border border-slate-200 px-3 py-1.5 disabled:opacity-40 dark:border-slate-700"
                    >
                      Previous
                    </button>
                    <button
                      type="button"
                      disabled={feed.page * feed.page_size >= feed.total}
                      onClick={() =>
                        setFilters((f) => ({ ...f, page: (f.page || 1) + 1 }))
                      }
                      className="rounded-lg border border-slate-200 px-3 py-1.5 disabled:opacity-40 dark:border-slate-700"
                    >
                      Next
                    </button>
                  </div>
                </div>
              )}
            </>
          ) : (
            <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-12 text-center dark:border-slate-700 dark:bg-slate-900/60">
              <Briefcase className="mx-auto h-10 w-10 text-slate-400" />
              <h3 className="mt-3 text-base font-semibold text-slate-900 dark:text-white">
                No matching jobs yet
              </h3>
              <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
                Upload your resume first, then click &ldquo;Fetch Fresh Jobs&rdquo; to aggregate
                and rank roles across LinkedIn, Indeed, and Naukri.
              </p>
              <div className="mt-5 flex justify-center gap-3">
                <Link
                  href="/resume"
                  className="rounded-xl bg-blue-600 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-700"
                >
                  Upload Resume
                </Link>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

function StatCard({
  icon: Icon,
  label,
  value,
  accent,
}: {
  icon: React.ComponentType<{ className?: string }>;
  label: string;
  value: string;
  accent: string;
}) {
  return (
    <div className="flex items-center gap-3.5 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm dark:border-slate-800 dark:bg-slate-900/90">
      <div className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-xl ${accent}`}>
        <Icon className="h-5 w-5" />
      </div>
      <div className="min-w-0">
        <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
          {label}
        </div>
        <div className="truncate text-base font-bold text-slate-900 dark:text-white">
          {value}
        </div>
      </div>
    </div>
  );
}
