"use client";

import React, { useState } from "react";
import {
  CheckCircle2,
  FileUp,
  Loader2,
  Plus,
  Save,
  Sparkles,
  X,
} from "lucide-react";
import { api } from "@/lib/api";
import type { ParsedResumeData, ResumeResponse } from "@/lib/types";

interface ResumeUploaderProps {
  initialResume: ResumeResponse | null;
  onUpdated: (resume: ResumeResponse) => void;
}

export function ResumeUploader({ initialResume, onUpdated }: ResumeUploaderProps) {
  const [resume, setResume] = useState<ResumeResponse | null>(initialResume);
  const [parsed, setParsed] = useState<ParsedResumeData | null>(
    initialResume?.parsed_data ?? null
  );
  const [dragging, setDragging] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [skillInput, setSkillInput] = useState("");
  const [roleInput, setRoleInput] = useState("");
  const [locationInput, setLocationInput] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  const handleFile = async (file: File) => {
    setError(null);
    setSuccessMsg(null);
    const lower = file.name.toLowerCase();
    if (!lower.endsWith(".pdf") && !lower.endsWith(".docx")) {
      setError("Please upload a .pdf or .docx file.");
      return;
    }
    if (file.size > 5 * 1024 * 1024) {
      setError("File size must not exceed 5MB.");
      return;
    }

    setUploading(true);
    try {
      const result = await api.resume.upload(file);
      setResume(result);
      setParsed(result.parsed_data);
      onUpdated(result);
      setSuccessMsg("Resume parsed, embedded, and matched against jobs.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to upload resume.");
    } finally {
      setUploading(false);
    }
  };

  const addTag = (
    field: "skills" | "target_roles" | "preferred_locations",
    value: string,
    clearFn: (v: string) => void
  ) => {
    if (!parsed || !value.trim()) return;
    const trimmed = value.trim();
    if (!parsed[field].includes(trimmed)) {
      setParsed({ ...parsed, [field]: [...parsed[field], trimmed] });
    }
    clearFn("");
  };

  const removeTag = (
    field: "skills" | "target_roles" | "preferred_locations",
    value: string
  ) => {
    if (!parsed) return;
    setParsed({
      ...parsed,
      [field]: parsed[field].filter((item) => item !== value),
    });
  };

  const handleSaveEdits = async () => {
    if (!parsed) return;
    setSaving(true);
    setError(null);
    setSuccessMsg(null);
    try {
      const updated = await api.resume.update(parsed);
      setResume(updated);
      setParsed(updated.parsed_data);
      onUpdated(updated);
      setSuccessMsg("Profile skills & vector embedding updated successfully.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to save resume updates.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Drag and Drop Uploader */}
      <label
        onDragOver={(e) => {
          e.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDragging(false);
          const dropped = e.dataTransfer.files?.[0];
          if (dropped) handleFile(dropped);
        }}
        className={`flex cursor-pointer flex-col items-center justify-center rounded-2xl border-2 border-dashed p-8 text-center transition ${
          dragging
            ? "border-blue-500 bg-blue-50/70 dark:bg-blue-950/30"
            : "border-slate-300 bg-white hover:border-blue-400 dark:border-slate-700 dark:bg-slate-900/80"
        }`}
      >
        <input
          type="file"
          accept=".pdf,.docx"
          className="hidden"
          onChange={(e) => {
            const file = e.target.files?.[0];
            if (file) handleFile(file);
          }}
        />
        {uploading ? (
          <>
            <Loader2 className="h-10 w-10 animate-spin text-blue-600" />
            <p className="mt-3 text-sm font-medium text-slate-700 dark:text-slate-300">
              Extracting text, parsing with AI & generating 768-dim vector embedding...
            </p>
          </>
        ) : (
          <>
            <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-blue-50 text-blue-600 dark:bg-blue-950/60 dark:text-blue-400">
              <FileUp className="h-6 w-6" />
            </div>
            <p className="mt-3 text-base font-semibold text-slate-900 dark:text-white">
              Drop your resume here, or click to browse
            </p>
            <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
              Supports PDF and DOCX up to 5MB
              {resume ? ` • Current: ${resume.file_name}` : ""}
            </p>
          </>
        )}
      </label>

      {error && (
        <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700 dark:border-red-900 dark:bg-red-950/50 dark:text-red-300">
          {error}
        </div>
      )}
      {successMsg && (
        <div className="flex items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-700 dark:border-emerald-900 dark:bg-emerald-950/50 dark:text-emerald-300">
          <CheckCircle2 className="h-4 w-4 shrink-0" />
          {successMsg}
        </div>
      )}

      {/* Parsed Fields & Skills Editor */}
      {parsed && (
        <div className="space-y-6 rounded-2xl border border-slate-200 bg-white p-6 shadow-sm dark:border-slate-800 dark:bg-slate-900/90">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-4 dark:border-slate-800">
            <div className="flex items-center gap-2">
              <Sparkles className="h-5 w-5 text-blue-600" />
              <h2 className="text-lg font-semibold text-slate-900 dark:text-white">
                Parsed Profile & Skills Editor
              </h2>
            </div>
            <button
              type="button"
              onClick={handleSaveEdits}
              disabled={saving}
              className="inline-flex items-center gap-2 rounded-xl bg-blue-600 px-4 py-2 text-sm font-semibold text-white shadow-sm transition hover:bg-blue-700 disabled:opacity-60"
            >
              {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
              Save & Re-Score Jobs
            </button>
          </div>

          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <div>
              <label className="text-xs font-medium text-slate-500 dark:text-slate-400">
                Full Name
              </label>
              <input
                type="text"
                value={parsed.full_name}
                onChange={(e) => setParsed({ ...parsed, full_name: e.target.value })}
                className="mt-1 w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950 dark:text-white"
              />
            </div>
            <div>
              <label className="text-xs font-medium text-slate-500 dark:text-slate-400">
                Email
              </label>
              <input
                type="email"
                value={parsed.email}
                onChange={(e) => setParsed({ ...parsed, email: e.target.value })}
                className="mt-1 w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950 dark:text-white"
              />
            </div>
            <div>
              <label className="text-xs font-medium text-slate-500 dark:text-slate-400">
                Phone
              </label>
              <input
                type="text"
                value={parsed.phone}
                onChange={(e) => setParsed({ ...parsed, phone: e.target.value })}
                className="mt-1 w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950 dark:text-white"
              />
            </div>
            <div>
              <label className="text-xs font-medium text-slate-500 dark:text-slate-400">
                Experience (Years)
              </label>
              <input
                type="number"
                step="0.5"
                min="0"
                max="50"
                value={parsed.experience_years}
                onChange={(e) =>
                  setParsed({ ...parsed, experience_years: Number(e.target.value) || 0 })
                }
                className="mt-1 w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950 dark:text-white"
              />
            </div>
          </div>

          <div>
            <label className="text-xs font-medium text-slate-500 dark:text-slate-400">
              Professional Summary
            </label>
            <textarea
              rows={3}
              value={parsed.summary}
              onChange={(e) => setParsed({ ...parsed, summary: e.target.value })}
              className="mt-1 w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950 dark:text-white"
            />
          </div>

          {/* Target Roles */}
          <TagSection
            label="Target Job Roles"
            items={parsed.target_roles}
            inputValue={roleInput}
            placeholder="Add role (e.g. Staff Backend Engineer)"
            onInputChange={setRoleInput}
            onAdd={() => addTag("target_roles", roleInput, setRoleInput)}
            onRemove={(val) => removeTag("target_roles", val)}
            badgeClass="bg-indigo-50 text-indigo-700 dark:bg-indigo-950/60 dark:text-indigo-300"
          />

          {/* Skills */}
          <TagSection
            label="Extracted Skills"
            items={parsed.skills}
            inputValue={skillInput}
            placeholder="Add skill (e.g. Kubernetes, FastAPI)"
            onInputChange={setSkillInput}
            onAdd={() => addTag("skills", skillInput, setSkillInput)}
            onRemove={(val) => removeTag("skills", val)}
            badgeClass="bg-blue-50 text-blue-700 dark:bg-blue-950/60 dark:text-blue-300"
          />

          {/* Preferred Locations */}
          <TagSection
            label="Preferred Locations"
            items={parsed.preferred_locations}
            inputValue={locationInput}
            placeholder="Add location (e.g. Bengaluru, Remote)"
            onInputChange={setLocationInput}
            onAdd={() => addTag("preferred_locations", locationInput, setLocationInput)}
            onRemove={(val) => removeTag("preferred_locations", val)}
            badgeClass="bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300"
          />
        </div>
      )}
    </div>
  );
}

function TagSection({
  label,
  items,
  inputValue,
  placeholder,
  onInputChange,
  onAdd,
  onRemove,
  badgeClass,
}: {
  label: string;
  items: string[];
  inputValue: string;
  placeholder: string;
  onInputChange: (val: string) => void;
  onAdd: () => void;
  onRemove: (val: string) => void;
  badgeClass: string;
}) {
  return (
    <div className="space-y-2">
      <label className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
        {label}
      </label>
      <div className="flex flex-wrap gap-2">
        {items.map((item) => (
          <span
            key={item}
            className={`inline-flex items-center gap-1 rounded-full px-3 py-1 text-xs font-medium ${badgeClass}`}
          >
            {item}
            <button
              type="button"
              onClick={() => onRemove(item)}
              aria-label={`Remove ${item}`}
              className="rounded-full p-0.5 hover:bg-black/10 dark:hover:bg-white/10"
            >
              <X className="h-3 w-3" />
            </button>
          </span>
        ))}
      </div>
      <div className="flex gap-2">
        <input
          type="text"
          value={inputValue}
          onChange={(e) => onInputChange(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              onAdd();
            }
          }}
          placeholder={placeholder}
          className="flex-1 rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-sm dark:border-slate-700 dark:bg-slate-950 dark:text-white"
        />
        <button
          type="button"
          onClick={onAdd}
          className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-3 py-1.5 text-sm font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
        >
          <Plus className="h-4 w-4" />
          Add
        </button>
      </div>
    </div>
  );
}
