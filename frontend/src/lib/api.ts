import type {
  AlertPreferences,
  JobFeedResponse,
  JobRefreshResponse,
  JobSource,
  JobStatus,
  NotificationLogItem,
  ParsedResumeData,
  ResumePreviewResponse,
  ResumeResponse,
  TestAlertResponse,
  TokenResponse,
  User,
  WorkMode,
} from "./types";

const API_BASE_URL = (
  process.env.NEXT_PUBLIC_API_URL || "http://localhost:8000/api/v1"
).replace(/\/+$/, "");

const TOKEN_STORAGE_KEY = "jobpulse_access_token";

export class ApiError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

export function getStoredToken(): string | null {
  if (typeof window === "undefined") return null;
  return window.localStorage.getItem(TOKEN_STORAGE_KEY);
}

export function setStoredToken(token: string | null): void {
  if (typeof window === "undefined") return;
  if (token) {
    window.localStorage.setItem(TOKEN_STORAGE_KEY, token);
  } else {
    window.localStorage.removeItem(TOKEN_STORAGE_KEY);
  }
}

async function request<T>(
  path: string,
  options: RequestInit = {},
  authenticated = true
): Promise<T> {
  const headers = new Headers(options.headers);
  if (!(options.body instanceof FormData) && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }

  if (authenticated) {
    const token = getStoredToken();
    if (token) {
      headers.set("Authorization", `Bearer ${token}`);
    }
  }

  const response = await fetch(`${API_BASE_URL}${path}`, {
    ...options,
    headers,
  });

  if (response.status === 401 && authenticated) {
    setStoredToken(null);
  }

  const isJson = response.headers.get("content-type")?.includes("application/json");
  const data = isJson ? await response.json() : null;

  if (!response.ok) {
    const message =
      (data && (data.detail || data.message)) ||
      `Request failed with status ${response.status}`;
    throw new ApiError(response.status, message);
  }

  return data as T;
}

export interface JobQueryFilters {
  source?: JobSource | "";
  min_score?: number;
  days?: number | "";
  work_mode?: WorkMode | "";
  status?: JobStatus | "";
  q?: string;
  page?: number;
  page_size?: number;
}

export const api = {
  auth: {
    register: (payload: { email: string; password: string; full_name: string }) =>
      request<TokenResponse>("/auth/register", {
        method: "POST",
        body: JSON.stringify(payload),
      }, false),
    login: (payload: { email: string; password: string }) =>
      request<TokenResponse>("/auth/login", {
        method: "POST",
        body: JSON.stringify(payload),
      }, false),
    me: () => request<User>("/auth/me"),
    forgotPassword: (email: string) =>
      request<{ message: string }>("/auth/forgot-password", {
        method: "POST",
        body: JSON.stringify({ email }),
      }, false),
    resetPassword: (token: string, new_password: string) =>
      request<{ message: string }>("/auth/reset-password", {
        method: "POST",
        body: JSON.stringify({ token, new_password }),
      }, false),
  },

  resume: {
    get: () => request<ResumeResponse>("/resume"),
    upload: (file: File) => {
      const formData = new FormData();
      formData.append("file", file);
      return request<ResumeResponse>("/resume/upload", {
        method: "POST",
        body: formData,
      });
    },
    update: (parsed_data: ParsedResumeData) =>
      request<ResumeResponse>("/resume", {
        method: "PUT",
        body: JSON.stringify({ parsed_data }),
      }),
    previewMatches: (file: File) => {
      const formData = new FormData();
      formData.append("file", file);
      return request<ResumePreviewResponse>(
        "/resume/preview-matches",
        { method: "POST", body: formData },
        false
      );
    },
  },

  jobs: {
    list: (filters: JobQueryFilters = {}) => {
      const params = new URLSearchParams();
      if (filters.source) params.set("source", filters.source);
      if (filters.min_score !== undefined && filters.min_score > 0) {
        params.set("min_score", String(filters.min_score));
      }
      if (filters.days) params.set("days", String(filters.days));
      if (filters.work_mode) params.set("work_mode", filters.work_mode);
      if (filters.status) params.set("status", filters.status);
      if (filters.q) params.set("q", filters.q);
      if (filters.page) params.set("page", String(filters.page));
      if (filters.page_size) params.set("page_size", String(filters.page_size));
      const qs = params.toString();
      return request<JobFeedResponse>(`/jobs${qs ? `?${qs}` : ""}`);
    },
    refresh: () =>
      request<JobRefreshResponse>("/jobs/refresh", { method: "POST" }),
    updateStatus: (jobId: string, status: JobStatus) =>
      request<{ job_id: string; status: JobStatus }>(`/jobs/${jobId}/status`, {
        method: "PATCH",
        body: JSON.stringify({ status }),
      }),
  },

  alerts: {
    getPreferences: () => request<AlertPreferences>("/alerts/preferences"),
    updatePreferences: (payload: Omit<AlertPreferences, "user_id" | "updated_at">) =>
      request<AlertPreferences>("/alerts/preferences", {
        method: "PUT",
        body: JSON.stringify(payload),
      }),
    testSend: () =>
      request<TestAlertResponse>("/alerts/test-send", { method: "POST" }),
    getLogs: () => request<NotificationLogItem[]>("/alerts/logs"),
  },
};
