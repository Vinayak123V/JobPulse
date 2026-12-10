"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowRight, Loader2 } from "lucide-react";
import { useAuth } from "@/components/AuthProvider";
import { ResumeUploader } from "@/components/ResumeUploader";
import { ApiError, api } from "@/lib/api";
import type { ResumeResponse } from "@/lib/types";

export default function ResumePage() {
  const router = useRouter();
  const { user, loading: authLoading } = useAuth();
  const [resume, setResume] = useState<ResumeResponse | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (!authLoading && !user) {
      router.replace("/login");
      return;
    }
    if (!user) return;

    (async () => {
      try {
        const res = await api.resume.get();
        setResume(res);
      } catch (err) {
        if (!(err instanceof ApiError && err.status === 404)) {
          console.error(err);
        }
      } finally {
        setLoading(false);
      }
    })();
  }, [user, authLoading, router]);

  if (authLoading || loading || !user) {
    return (
      <div className="flex items-center justify-center py-24">
        <Loader2 className="h-7 w-7 animate-spin text-blue-600" />
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-5xl space-y-6 px-4 py-8 sm:px-6 lg:px-8">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900 dark:text-white">
            Resume &amp; Skills Manager
          </h1>
          <p className="text-sm text-slate-500 dark:text-slate-400">
            Upload your PDF or DOCX resume and fine-tune the AI-extracted skills and target roles.
          </p>
        </div>
        {resume && (
          <Link
            href="/dashboard"
            className="inline-flex items-center gap-1.5 rounded-xl bg-slate-900 px-4 py-2 text-sm font-semibold text-white hover:bg-slate-800 dark:bg-white dark:text-slate-900 dark:hover:bg-slate-200"
          >
            View Matched Jobs
            <ArrowRight className="h-4 w-4" />
          </Link>
        )}
      </div>

      <ResumeUploader initialResume={resume} onUpdated={setResume} />
    </div>
  );
}
