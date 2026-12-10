"use client";

import { useState } from "react";
import Link from "next/link";
import {
  ArrowRight,
  BellRing,
  CheckCircle2,
  Cpu,
  FileUp,
  Layers,
  Loader2,
  Sparkles,
} from "lucide-react";
import { api } from "@/lib/api";
import type { ResumePreviewResponse } from "@/lib/types";
import { MatchScoreRing } from "@/components/MatchScoreRing";
import { PlatformBadge } from "@/components/PlatformBadge";

export default function LandingPage() {
  const [previewLoading, setPreviewLoading] = useState(false);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [previewData, setPreviewData] = useState<ResumePreviewResponse | null>(null);

  const handlePreviewUpload = async (file: File) => {
    setPreviewError(null);
    setPreviewLoading(true);
    try {
      const res = await api.resume.previewMatches(file);
      setPreviewData(res);
    } catch (err) {
      setPreviewError(
        err instanceof Error ? err.message : "Could not preview resume matches."
      );
    } finally {
      setPreviewLoading(false);
    }
  };

  return (
    <div className="mx-auto max-w-7xl px-4 py-12 sm:px-6 lg:px-8">
      {/* Hero */}
      <section className="relative overflow-hidden rounded-3xl border border-slate-200 bg-white px-6 py-14 shadow-sm dark:border-slate-800 dark:bg-slate-900/70 sm:px-12 lg:py-20">
        <div className="mx-auto max-w-3xl text-center">
          <div className="inline-flex items-center gap-2 rounded-full border border-blue-200 bg-blue-50 px-3.5 py-1 text-xs font-semibold text-blue-700 dark:border-blue-900 dark:bg-blue-950/60 dark:text-blue-300">
            <Sparkles className="h-3.5 w-3.5" />
            AI Job Aggregator for LinkedIn, Indeed &amp; Naukri
          </div>

          <h1 className="mt-6 text-4xl font-extrabold tracking-tight text-slate-900 dark:text-white sm:text-5xl">
            Stop scrolling 3 job boards.{" "}
            <span className="bg-gradient-to-r from-blue-600 to-indigo-500 bg-clip-text text-transparent">
              Let your resume rank every role.
            </span>
          </h1>

          <p className="mt-5 text-lg text-slate-600 dark:text-slate-300">
            JobPulse parses your resume with Gemini AI, deduplicates identical listings across
            LinkedIn, Indeed, and Naukri, scores semantic + skill fit with pgvector, and delivers
            instant or daily alerts when high-match jobs drop.
          </p>

          <div className="mt-8 flex flex-wrap items-center justify-center gap-4">
            <label className="inline-flex cursor-pointer items-center gap-2 rounded-xl bg-blue-600 px-6 py-3.5 text-sm font-semibold text-white shadow-md transition hover:bg-blue-700">
              <input
                type="file"
                accept=".pdf,.docx"
                className="hidden"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) handlePreviewUpload(f);
                }}
              />
              {previewLoading ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <FileUp className="h-4 w-4" />
              )}
              Upload Resume to Preview Matches
            </label>

            <Link
              href="/login?mode=register"
              className="inline-flex items-center gap-2 rounded-xl border border-slate-300 bg-white px-6 py-3.5 text-sm font-semibold text-slate-800 transition hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-200 dark:hover:bg-slate-800"
            >
              Create Free Account
              <ArrowRight className="h-4 w-4" />
            </Link>
          </div>

          {previewError && (
            <p className="mt-4 text-sm text-red-600 dark:text-red-400">{previewError}</p>
          )}
        </div>
      </section>

      {/* Live Preview Results (if uploaded on landing page) */}
      {previewData && (
        <section className="mt-10 space-y-5 rounded-3xl border border-blue-200 bg-white p-6 shadow-sm dark:border-blue-900/60 dark:bg-slate-900/90">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-4 dark:border-slate-800">
            <div>
              <h2 className="text-xl font-bold text-slate-900 dark:text-white">
                Instant AI Resume Analysis
              </h2>
              <p className="text-sm text-slate-500 dark:text-slate-400">
                Detected {previewData.parsed_data.skills.length} skills &bull; Target roles:{" "}
                {previewData.parsed_data.target_roles.join(", ")}
              </p>
            </div>
            <Link
              href="/login?mode=register"
              className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-700"
            >
              Save Profile &amp; Enable Alerts
              <ArrowRight className="h-3.5 w-3.5" />
            </Link>
          </div>

          <div className="flex flex-wrap gap-1.5">
            {previewData.parsed_data.skills.map((skill) => (
              <span
                key={skill}
                className="rounded-full bg-blue-50 px-3 py-1 text-xs font-medium text-blue-700 dark:bg-blue-950/60 dark:text-blue-300"
              >
                {skill}
              </span>
            ))}
          </div>

          {previewData.preview_matches.length > 0 ? (
            <div className="grid gap-4 md:grid-cols-2">
              {previewData.preview_matches.map((m) => (
                <div
                  key={m.job_id}
                  className="flex items-start justify-between gap-4 rounded-xl border border-slate-200 p-4 dark:border-slate-800"
                >
                  <div className="space-y-1.5">
                    <PlatformBadge source={m.source} />
                    <h3 className="font-semibold text-slate-900 dark:text-white">{m.title}</h3>
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      {m.company} &bull; {m.location}
                    </p>
                    <div className="flex flex-wrap gap-1 pt-1">
                      {m.matched_skills.slice(0, 4).map((s) => (
                        <span
                          key={s}
                          className="rounded bg-emerald-50 px-1.5 py-0.5 text-[11px] font-medium text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300"
                        >
                          ✓ {s}
                        </span>
                      ))}
                    </div>
                  </div>
                  <MatchScoreRing score={m.match_score} size={52} />
                </div>
              ))}
            </div>
          ) : (
            <p className="text-sm text-slate-500 dark:text-slate-400">
              Your resume parsed cleanly! Sign up to fetch live jobs from LinkedIn, Indeed, and
              Naukri into your dashboard.
            </p>
          )}
        </section>
      )}

      {/* How It Works */}
      <section className="mt-14">
        <h2 className="text-center text-2xl font-bold text-slate-900 dark:text-white">
          How JobPulse Works
        </h2>
        <div className="mt-8 grid gap-6 md:grid-cols-3">
          {[
            {
              icon: Cpu,
              title: "1. Parse & Embed Your Resume",
              desc: "Drop a PDF or DOCX. Gemini extracts your skills, experience, and target roles into a 768-dim pgvector embedding.",
            },
            {
              icon: Layers,
              title: "2. Aggregate & Deduplicate",
              desc: "Every 4 hours our Celery workers fetch LinkedIn, Indeed, and Naukri, merging cross-posted duplicates via content hashing.",
            },
            {
              icon: BellRing,
              title: "3. Rank & Notify Automatically",
              desc: "Hybrid scoring (60% cosine similarity + 40% skill overlap) surfaces top matches via Email and Telegram.",
            },
          ].map(({ icon: Icon, title, desc }) => (
            <div
              key={title}
              className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm dark:border-slate-800 dark:bg-slate-900/70"
            >
              <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-blue-50 text-blue-600 dark:bg-blue-950/60 dark:text-blue-400">
                <Icon className="h-5 w-5" />
              </div>
              <h3 className="mt-4 text-lg font-semibold text-slate-900 dark:text-white">
                {title}
              </h3>
              <p className="mt-2 text-sm leading-relaxed text-slate-600 dark:text-slate-400">
                {desc}
              </p>
            </div>
          ))}
        </div>
      </section>

      {/* Feature Checklist */}
      <section className="mt-12 rounded-2xl border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-slate-900/60">
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {[
            "Cross-platform deduplication",
            "Matched & Missing skill badges",
            "Resend Email + Telegram alerts",
            "Zero duplicate notifications",
          ].map((feat) => (
            <div key={feat} className="flex items-center gap-2 text-sm font-medium text-slate-700 dark:text-slate-300">
              <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-500" />
              {feat}
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}
