export type JobSource =
  | "linkedin"
  | "indeed"
  | "naukri"
  | "remotive"
  | "arbeitnow"
  | "himalayas"
  | "jobicy";
export type JobStatus = "new" | "saved" | "applied" | "dismissed";
export type WorkMode = "remote" | "hybrid" | "onsite";
export type AlertFrequency = "instant" | "daily_digest" | "weekly";
export type WorkModePreference = "any" | WorkMode;

export interface User {
  id: string;
  email: string;
  full_name: string;
  created_at: string;
}

export interface TokenResponse {
  access_token: string;
  token_type: string;
  user: User;
}

export interface EducationItem {
  degree: string;
  institution: string;
  year?: string | null;
}

export interface ParsedResumeData {
  full_name: string;
  email: string;
  phone: string;
  target_roles: string[];
  skills: string[];
  experience_years: number;
  education: EducationItem[];
  preferred_locations: string[];
  summary: string;
}

export interface ResumeResponse {
  id: string;
  user_id: string;
  file_url: string;
  file_name: string;
  raw_text: string;
  parsed_data: ParsedResumeData;
  has_embedding: boolean;
  updated_at: string;
}

export interface ResumePreviewMatch {
  job_id: string;
  title: string;
  company: string;
  location: string;
  source: JobSource;
  match_score: number;
  matched_skills: string[];
  missing_skills: string[];
  apply_url: string;
}

export interface ResumePreviewResponse {
  parsed_data: ParsedResumeData;
  preview_matches: ResumePreviewMatch[];
}

export interface JobListing {
  id: string;
  match_id?: string | null;
  source: JobSource;
  external_id: string;
  content_hash: string;
  title: string;
  company: string;
  location: string;
  job_type?: string | null;
  work_mode: string;
  description: string;
  apply_url: string;
  salary?: string | null;
  also_seen_on: string[];
  posted_at: string;
  match_score: number;
  semantic_score: number;
  skill_score: number;
  matched_skills: string[];
  missing_skills: string[];
  status: JobStatus;
  notified_at?: string | null;
}

export interface DashboardStats {
  total_matched_jobs: number;
  new_today: number;
  saved_jobs: number;
  applied_jobs: number;
  platforms_monitored: string[];
  alert_status: string;
}

export interface JobFeedResponse {
  stats: DashboardStats;
  items: JobListing[];
  total: number;
  page: number;
  page_size: number;
}

export interface JobRefreshResponse {
  fetched_count: number;
  new_jobs_inserted: number;
  deduplicated_count: number;
  matches_computed: number;
}

export interface AlertPreferences {
  user_id?: string;
  email_enabled: boolean;
  telegram_chat_id: string | null;
  frequency: AlertFrequency;
  min_match_score: number;
  preferred_locations: string[];
  expected_salary_min: number | null;
  expected_salary_max: number | null;
  work_mode: WorkModePreference;
  updated_at?: string;
}

export interface NotificationLogItem {
  id: string;
  job_id: string;
  channel: string;
  status: string;
  error_message?: string | null;
  sent_at: string;
}

export interface TestAlertResponse {
  email_sent: boolean;
  telegram_sent: boolean;
  details: string;
}
