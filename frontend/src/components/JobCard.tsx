"use client";

import {
  Bookmark,
  BookmarkCheck,
  Building2,
  CheckCircle2,
  Clock,
  ExternalLink,
  MapPin,
  X,
} from "lucide-react";
import type { JobListing, JobStatus } from "@/lib/types";
import { MatchScoreRing } from "./MatchScoreRing";
import { PlatformBadge } from "./PlatformBadge";

function formatRelativeTime(isoDate: string): string {
  const diffMs = Date.now() - new Date(isoDate).getTime();
  const hours = Math.max(1, Math.floor(diffMs / (1000 * 60 * 60)));
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  if (days < 30) return `${days}d ago`;
  return `${Math.floor(days / 30)}mo ago`;
}

interface JobCardProps {
  job: JobListing;
  onStatusChange: (jobId: string, status: JobStatus) => Promise<void>;
}

export function JobCard({ job, onStatusChange }: JobCardProps) {
  const isSaved = job.status === "saved";
  const isApplied = job.status === "applied";

  return (
    <article className="group rounded-2xl border border-slate-200 bg-white p-5 shadow-sm transition hover:border-blue-300 hover:shadow-md dark:border-slate-800 dark:bg-slate-900/90 dark:hover:border-blue-800">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0 flex-1 space-y-2">
          <div className="flex flex-wrap items-center gap-2">
            <PlatformBadge source={job.source} alsoSeenOn={job.also_seen_on} />
            <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-xs font-medium capitalize text-slate-700 dark:bg-slate-800 dark:text-slate-300">
              {job.work_mode}
            </span>
            <span className="inline-flex items-center gap-1 text-xs text-slate-500 dark:text-slate-400">
              <Clock className="h-3.5 w-3.5" />
              {formatRelativeTime(job.posted_at)}
            </span>
          </div>

          <h3 className="text-lg font-semibold text-slate-900 dark:text-white">
            {job.title}
          </h3>

          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-slate-600 dark:text-slate-300">
            <span className="inline-flex items-center gap-1.5 font-medium">
              <Building2 className="h-4 w-4 text-slate-400" />
              {job.company}
            </span>
            <span className="inline-flex items-center gap-1.5">
              <MapPin className="h-4 w-4 text-slate-400" />
              {job.location}
            </span>
            {job.salary && (
              <span className="font-medium text-emerald-700 dark:text-emerald-400">
                {job.salary}
              </span>
            )}
          </div>
        </div>

        <div className="flex items-center gap-3 self-start">
          <div className="text-right">
            <div className="text-[11px] font-medium uppercase tracking-wider text-slate-400">
              Match
            </div>
            <div className="text-xs text-slate-500 dark:text-slate-400">
              {Math.round(job.semantic_score)}% AI · {Math.round(job.skill_score)}% Skills
            </div>
          </div>
          <MatchScoreRing score={job.match_score} />
        </div>
      </div>

      <p className="mt-3 line-clamp-2 text-sm text-slate-600 dark:text-slate-400">
        {job.description}
      </p>

      {(job.matched_skills.length > 0 || job.missing_skills.length > 0) && (
        <div className="mt-4 flex flex-wrap gap-1.5">
          {job.matched_skills.slice(0, 6).map((skill) => (
            <span
              key={`matched-${skill}`}
              className="rounded-md bg-emerald-50 px-2 py-0.5 text-xs font-medium text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300"
            >
              ✓ {skill}
            </span>
          ))}
          {job.missing_skills.slice(0, 4).map((skill) => (
            <span
              key={`missing-${skill}`}
              className="rounded-md border border-amber-200 bg-amber-50/70 px-2 py-0.5 text-xs font-medium text-amber-700 dark:border-amber-900 dark:bg-amber-950/40 dark:text-amber-300"
            >
              + {skill}
            </span>
          ))}
        </div>
      )}

      <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-3.5 dark:border-slate-800">
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => onStatusChange(job.id, isSaved ? "new" : "saved")}
            className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium transition ${
              isSaved
                ? "border-blue-300 bg-blue-50 text-blue-700 dark:border-blue-800 dark:bg-blue-950/60 dark:text-blue-300"
                : "border-slate-200 text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
            }`}
          >
            {isSaved ? <BookmarkCheck className="h-3.5 w-3.5" /> : <Bookmark className="h-3.5 w-3.5" />}
            {isSaved ? "Saved" : "Save Job"}
          </button>

          <button
            type="button"
            onClick={() => onStatusChange(job.id, isApplied ? "new" : "applied")}
            className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium transition ${
              isApplied
                ? "border-emerald-300 bg-emerald-50 text-emerald-700 dark:border-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300"
                : "border-slate-200 text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
            }`}
          >
            <CheckCircle2 className="h-3.5 w-3.5" />
            {isApplied ? "Applied" : "Mark Applied"}
          </button>

          <button
            type="button"
            onClick={() => onStatusChange(job.id, "dismissed")}
            title="Dismiss listing"
            className="inline-flex items-center gap-1 rounded-lg px-2 py-1.5 text-xs font-medium text-slate-400 transition hover:bg-slate-100 hover:text-slate-600 dark:hover:bg-slate-800 dark:hover:text-slate-200"
          >
            <X className="h-3.5 w-3.5" />
            Dismiss
          </button>
        </div>

        <a
          href={job.apply_url}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-4 py-1.5 text-xs font-semibold text-white shadow-sm transition hover:bg-blue-700"
        >
          Apply Now
          <ExternalLink className="h-3.5 w-3.5" />
        </a>
      </div>
    </article>
  );
}
