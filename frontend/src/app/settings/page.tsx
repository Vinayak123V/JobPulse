"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import {
  Bell,
  CheckCircle2,
  Loader2,
  Mail,
  Plus,
  Save,
  Send,
  X,
} from "lucide-react";
import { useAuth } from "@/components/AuthProvider";
import { api } from "@/lib/api";
import type {
  AlertFrequency,
  AlertPreferences,
  NotificationLogItem,
  WorkModePreference,
} from "@/lib/types";

export default function SettingsPage() {
  const router = useRouter();
  const { user, loading: authLoading } = useAuth();

  const [prefs, setPrefs] = useState<AlertPreferences>({
    email_enabled: true,
    telegram_chat_id: "",
    frequency: "daily_digest",
    min_match_score: 70,
    preferred_locations: [],
    expected_salary_min: null,
    expected_salary_max: null,
    work_mode: "any",
  });
  const [logs, setLogs] = useState<NotificationLogItem[]>([]);
  const [locInput, setLocInput] = useState("");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!authLoading && !user) {
      router.replace("/login");
      return;
    }
    if (!user) return;

    (async () => {
      try {
        const [p, l] = await Promise.all([
          api.alerts.getPreferences(),
          api.alerts.getLogs(),
        ]);
        setPrefs({
          ...p,
          telegram_chat_id: p.telegram_chat_id || "",
        });
        setLogs(l);
      } catch (err) {
        setError(err instanceof Error ? err.message : "Failed to load preferences.");
      } finally {
        setLoading(false);
      }
    })();
  }, [user, authLoading, router]);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError(null);
    setStatusMsg(null);
    try {
      const updated = await api.alerts.updatePreferences({
        email_enabled: prefs.email_enabled,
        telegram_chat_id: prefs.telegram_chat_id?.trim() || null,
        frequency: prefs.frequency,
        min_match_score: prefs.min_match_score,
        preferred_locations: prefs.preferred_locations,
        expected_salary_min: prefs.expected_salary_min,
        expected_salary_max: prefs.expected_salary_max,
        work_mode: prefs.work_mode,
      });
      setPrefs({
        ...updated,
        telegram_chat_id: updated.telegram_chat_id || "",
      });
      setStatusMsg("Notification preferences saved.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to update settings.");
    } finally {
      setSaving(false);
    }
  };

  const handleTestSend = async () => {
    setTesting(true);
    setError(null);
    setStatusMsg(null);
    try {
      const res = await api.alerts.testSend();
      setStatusMsg(`Test alert result — ${res.details}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to send test alert.");
    } finally {
      setTesting(false);
    }
  };

  const addLocation = () => {
    const trimmed = locInput.trim();
    if (!trimmed) return;
    if (!prefs.preferred_locations.includes(trimmed)) {
      setPrefs({
        ...prefs,
        preferred_locations: [...prefs.preferred_locations, trimmed],
      });
    }
    setLocInput("");
  };

  if (authLoading || loading || !user) {
    return (
      <div className="flex items-center justify-center py-24">
        <Loader2 className="h-7 w-7 animate-spin text-blue-600" />
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-4xl space-y-6 px-4 py-8 sm:px-6 lg:px-8">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900 dark:text-white">
            Notification &amp; Alert Settings
          </h1>
          <p className="text-sm text-slate-500 dark:text-slate-400">
            Control how often JobPulse alerts you when matching jobs are discovered.
          </p>
        </div>
        <button
          type="button"
          onClick={handleTestSend}
          disabled={testing}
          className="inline-flex items-center gap-2 rounded-xl border border-blue-200 bg-blue-50 px-4 py-2 text-sm font-semibold text-blue-700 transition hover:bg-blue-100 disabled:opacity-60 dark:border-blue-800 dark:bg-blue-950/60 dark:text-blue-300"
        >
          {testing ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
          Test Send Sample Alert
        </button>
      </div>

      {statusMsg && (
        <div className="flex items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-700 dark:border-emerald-900 dark:bg-emerald-950/50 dark:text-emerald-300">
          <CheckCircle2 className="h-4 w-4 shrink-0" />
          {statusMsg}
        </div>
      )}
      {error && (
        <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700 dark:border-red-900 dark:bg-red-950/50 dark:text-red-300">
          {error}
        </div>
      )}

      <form
        onSubmit={handleSave}
        className="space-y-6 rounded-2xl border border-slate-200 bg-white p-6 shadow-sm dark:border-slate-800 dark:bg-slate-900/90"
      >
        {/* Channels */}
        <div className="grid gap-5 sm:grid-cols-2">
          <label className="flex cursor-pointer items-center justify-between rounded-xl border border-slate-200 p-4 dark:border-slate-800">
            <div className="flex items-center gap-3">
              <Mail className="h-5 w-5 text-blue-600" />
              <div>
                <div className="text-sm font-semibold text-slate-900 dark:text-white">
                  Email Alerts
                </div>
                <div className="text-xs text-slate-500 dark:text-slate-400">
                  Deliver HTML match digests to {user.email}
                </div>
              </div>
            </div>
            <input
              type="checkbox"
              checked={prefs.email_enabled}
              onChange={(e) => setPrefs({ ...prefs, email_enabled: e.target.checked })}
              className="h-4 w-4 accent-blue-600"
            />
          </label>

          <div className="rounded-xl border border-slate-200 p-4 dark:border-slate-800">
            <div className="flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-white">
              <Bell className="h-4 w-4 text-sky-500" />
              Telegram Chat ID (Optional)
            </div>
            <input
              type="text"
              value={prefs.telegram_chat_id || ""}
              onChange={(e) => setPrefs({ ...prefs, telegram_chat_id: e.target.value })}
              placeholder="e.g. 123456789"
              className="mt-2 w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-sm dark:border-slate-700 dark:bg-slate-950 dark:text-white"
            />
          </div>
        </div>

        {/* Frequency, Match Score Threshold, Work Mode */}
        <div className="grid gap-5 sm:grid-cols-3">
          <div>
            <label className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
              Alert Frequency
            </label>
            <select
              value={prefs.frequency}
              onChange={(e) =>
                setPrefs({ ...prefs, frequency: e.target.value as AlertFrequency })
              }
              className="mt-1.5 w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950 dark:text-white"
            >
              <option value="instant">Instant (Every 4h scan)</option>
              <option value="daily_digest">Daily Digest</option>
              <option value="weekly">Weekly Summary</option>
            </select>
          </div>

          <div>
            <label className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
              Work Mode Preference
            </label>
            <select
              value={prefs.work_mode}
              onChange={(e) =>
                setPrefs({ ...prefs, work_mode: e.target.value as WorkModePreference })
              }
              className="mt-1.5 w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950 dark:text-white"
            >
              <option value="any">Any Work Mode</option>
              <option value="remote">Remote Only</option>
              <option value="hybrid">Hybrid</option>
              <option value="onsite">On-site</option>
            </select>
          </div>

          <div>
            <div className="flex items-center justify-between">
              <label className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                Min Match Score
              </label>
              <span className="text-xs font-bold text-blue-600">
                {prefs.min_match_score}%+
              </span>
            </div>
            <input
              type="range"
              min={30}
              max={95}
              step={5}
              value={prefs.min_match_score}
              onChange={(e) =>
                setPrefs({ ...prefs, min_match_score: Number(e.target.value) })
              }
              className="mt-3 w-full accent-blue-600"
            />
          </div>
        </div>

        {/* Expected Salary Range */}
        <div className="grid gap-5 sm:grid-cols-2">
          <div>
            <label className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
              Expected Min Salary (Annual)
            </label>
            <input
              type="number"
              min={0}
              value={prefs.expected_salary_min ?? ""}
              onChange={(e) =>
                setPrefs({
                  ...prefs,
                  expected_salary_min: e.target.value ? Number(e.target.value) : null,
                })
              }
              placeholder="e.g. 1800000"
              className="mt-1.5 w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950 dark:text-white"
            />
          </div>
          <div>
            <label className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
              Expected Max Salary (Annual)
            </label>
            <input
              type="number"
              min={0}
              value={prefs.expected_salary_max ?? ""}
              onChange={(e) =>
                setPrefs({
                  ...prefs,
                  expected_salary_max: e.target.value ? Number(e.target.value) : null,
                })
              }
              placeholder="e.g. 4000000"
              className="mt-1.5 w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950 dark:text-white"
            />
          </div>
        </div>

        {/* Preferred Locations */}
        <div className="space-y-2">
          <label className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
            Preferred Job Locations
          </label>
          <div className="flex flex-wrap gap-2">
            {prefs.preferred_locations.map((loc) => (
              <span
                key={loc}
                className="inline-flex items-center gap-1 rounded-full bg-blue-50 px-3 py-1 text-xs font-medium text-blue-700 dark:bg-blue-950/60 dark:text-blue-300"
              >
                {loc}
                <button
                  type="button"
                  onClick={() =>
                    setPrefs({
                      ...prefs,
                      preferred_locations: prefs.preferred_locations.filter((l) => l !== loc),
                    })
                  }
                >
                  <X className="h-3 w-3" />
                </button>
              </span>
            ))}
          </div>
          <div className="flex gap-2">
            <input
              type="text"
              value={locInput}
              onChange={(e) => setLocInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  addLocation();
                }
              }}
              placeholder="Add location (e.g. Bengaluru, Remote, Hybrid)"
              className="flex-1 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950 dark:text-white"
            />
            <button
              type="button"
              onClick={addLocation}
              className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200"
            >
              <Plus className="h-4 w-4" />
              Add
            </button>
          </div>
        </div>

        <div className="flex justify-end border-t border-slate-100 pt-4 dark:border-slate-800">
          <button
            type="submit"
            disabled={saving}
            className="inline-flex items-center gap-2 rounded-xl bg-blue-600 px-5 py-2.5 text-sm font-semibold text-white shadow-sm transition hover:bg-blue-700 disabled:opacity-60"
          >
            {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
            Save Preferences
          </button>
        </div>
      </form>

      {/* Notification Delivery History */}
      <section className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm dark:border-slate-800 dark:bg-slate-900/90">
        <h2 className="text-base font-semibold text-slate-900 dark:text-white">
          Recent Notification Logs
        </h2>
        {logs.length === 0 ? (
          <p className="mt-2 text-sm text-slate-500 dark:text-slate-400">
            No automated notifications dispatched yet.
          </p>
        ) : (
          <div className="mt-4 overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-slate-200 text-xs uppercase text-slate-500 dark:border-slate-800">
                <tr>
                  <th className="py-2 pr-4">Channel</th>
                  <th className="py-2 pr-4">Status</th>
                  <th className="py-2 pr-4">Sent At</th>
                  <th className="py-2">Notes</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {logs.map((log) => (
                  <tr key={log.id}>
                    <td className="py-2 pr-4 capitalize">{log.channel}</td>
                    <td className="py-2 pr-4">
                      <span
                        className={`rounded-full px-2 py-0.5 text-xs font-medium ${
                          log.status === "sent"
                            ? "bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300"
                            : "bg-red-50 text-red-700 dark:bg-red-950/60 dark:text-red-300"
                        }`}
                      >
                        {log.status}
                      </span>
                    </td>
                    <td className="py-2 pr-4 text-xs text-slate-500">
                      {new Date(log.sent_at).toLocaleString()}
                    </td>
                    <td className="py-2 text-xs text-slate-500">
                      {log.error_message || "Delivered"}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
