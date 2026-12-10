import crypto from "crypto";
import type { JobSource, WorkMode } from "@/lib/types";
import { dbQuery, toPgVector } from "./db";
import { generateEmbedding } from "./gemini";

export interface NormalizedJob {
  external_id: string;
  source: JobSource;
  title: string;
  company: string;
  location: string;
  job_type: string | null;
  work_mode: WorkMode;
  salary_range: string | null;
  description: string;
  apply_url: string;
  posted_at: Date;
  content_hash: string;
}

export interface ResumeSearchContext {
  queries: string[];
  skills?: string[];
  locations: string[];
}

const CORP_SUFFIX_RE =
  /\b(inc|incorporated|llc|ltd|limited|pvt|private|corp|corporation|co|gmbh|technologies|solutions)\b\.?/gi;

export function normalizeTextComponent(value: string): string {
  return (value || "")
    .toLowerCase()
    .trim()
    .replace(CORP_SUFFIX_RE, "")
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function computeContentHash(
  company: string,
  title: string,
  location: string
): string {
  const normCompany = normalizeTextComponent(company);
  const normTitle = normalizeTextComponent(title);
  const primaryLoc = normalizeTextComponent((location || "").split(",")[0] || "");
  return crypto
    .createHash("sha256")
    .update(`${normCompany}|${normTitle}|${primaryLoc}`)
    .digest("hex");
}

export function inferWorkMode(
  location: string,
  title: string,
  description: string
): WorkMode {
  const blob = `${location} ${title} ${description.slice(0, 500)}`.toLowerCase();
  if (blob.includes("remote") || blob.includes("work from home") || blob.includes("wfh")) {
    return "remote";
  }
  if (blob.includes("hybrid")) return "hybrid";
  return "onsite";
}

function decodeHtmlEntities(input: string): string {
  return input
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function buildNormalizedJob(params: {
  external_id?: string;
  source: JobSource;
  title: string;
  company: string;
  location: string;
  job_type?: string | null;
  salary_range?: string | null;
  description: string;
  apply_url: string;
  posted_at?: Date;
  work_mode?: WorkMode;
}): NormalizedJob {
  const loc = params.location || "Remote";
  const work_mode = params.work_mode ?? inferWorkMode(loc, params.title, params.description);
  return {
    external_id:
      params.external_id ||
      crypto.createHash("md5").update(params.apply_url).digest("hex"),
    source: params.source,
    title: params.title.trim(),
    company: params.company.trim() || "Confidential",
    location: loc.trim(),
    job_type: params.job_type ?? "Full-time",
    work_mode,
    salary_range: params.salary_range ?? null,
    description: params.description.trim() || `${params.title} at ${params.company}`,
    apply_url: params.apply_url.trim(),
    posted_at:
      params.posted_at && !Number.isNaN(params.posted_at.getTime())
        ? params.posted_at
        : new Date(),
    content_hash: computeContentHash(params.company, params.title, loc),
  };
}

async function fetchSerpApiJobs(
  source: JobSource,
  siteFilter: string,
  query: string,
  location: string,
  limit: number
): Promise<NormalizedJob[]> {
  const apiKey = process.env.SERPAPI_API_KEY?.trim();
  if (!apiKey) return [];

  const params = new URLSearchParams({
    engine: "google_jobs",
    q: `${query} ${siteFilter}`.trim(),
    location: location || "India",
    api_key: apiKey,
  });

  try {
    const resp = await fetch(`https://serpapi.com/search.json?${params.toString()}`, {
      signal: AbortSignal.timeout(12000),
    });
    if (!resp.ok) return [];
    const data = (await resp.json()) as {
      jobs_results?: Array<{
        job_id?: string;
        title?: string;
        company_name?: string;
        location?: string;
        description?: string;
        share_link?: string;
        apply_options?: Array<{ link?: string }>;
        detected_extensions?: { schedule_type?: string; salary?: string };
      }>;
    };

    const results: NormalizedJob[] = [];
    for (const item of (data.jobs_results || []).slice(0, limit)) {
      const title = (item.title || "").trim();
      const company = (item.company_name || "").trim();
      const applyUrl = item.apply_options?.[0]?.link || item.share_link || "";
      if (!title || !company || !applyUrl) continue;
      results.push(
        buildNormalizedJob({
          external_id: item.job_id,
          source,
          title,
          company,
          location: item.location || location || "Remote",
          job_type: item.detected_extensions?.schedule_type || null,
          salary_range: item.detected_extensions?.salary || null,
          description: item.description || title,
          apply_url: applyUrl,
        })
      );
    }
    return results;
  } catch {
    return [];
  }
}

async function fetchLinkedInJobs(
  query: string,
  location: string,
  limit: number
): Promise<NormalizedJob[]> {
  const serp = await fetchSerpApiJobs("linkedin", "site:linkedin.com/jobs", query, location, limit);
  if (serp.length > 0) return serp;

  const params = new URLSearchParams({
    keywords: query,
    location: location || "Remote",
    start: "0",
  });
  const url = `https://www.linkedin.com/jobs-guest/jobs/api/seeMoreJobPostings/search?${params.toString()}`;

  try {
    const resp = await fetch(url, {
      headers: {
        "User-Agent":
          "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0.0.0 Safari/537.36",
      },
      signal: AbortSignal.timeout(10000),
    });
    if (!resp.ok) return [];
    const html = await resp.text();
    const cards = html.split('<div class="base-card').slice(1, limit + 1);
    const jobs: NormalizedJob[] = [];

    for (const card of cards) {
      const hrefMatch = card.match(/href="(https:\/\/[^"]*linkedin\.com\/jobs\/view\/[^"]+)"/);
      const titleMatch = card.match(/class="base-search-card__title[^"]*">([\s\S]*?)<\/h3>/);
      const companyMatch = card.match(/class="base-search-card__subtitle[^"]*">([\s\S]*?)<\/h4>/);
      const locMatch = card.match(/class="job-search-card__location[^"]*">([\s\S]*?)<\/span>/);
      const dateMatch = card.match(/datetime="([^"]+)"/);

      const applyUrl = hrefMatch ? decodeHtmlEntities(hrefMatch[1]).split("?")[0] : "";
      const title = titleMatch ? decodeHtmlEntities(titleMatch[1]) : "";
      const company = companyMatch ? decodeHtmlEntities(companyMatch[1]) : "";
      const loc = locMatch ? decodeHtmlEntities(locMatch[1]) : location || "Remote";
      if (!title || !company || !applyUrl) continue;

      jobs.push(
        buildNormalizedJob({
          source: "linkedin",
          title,
          company,
          location: loc,
          description: `${title} at ${company} in ${loc}. Search query: ${query}.`,
          apply_url: applyUrl,
          posted_at: dateMatch ? new Date(dateMatch[1]) : new Date(),
        })
      );
    }
    return jobs;
  } catch {
    return [];
  }
}

async function fetchIndeedJobs(
  query: string,
  location: string,
  limit: number
): Promise<NormalizedJob[]> {
  return fetchSerpApiJobs("indeed", "site:indeed.com OR site:indeed.co.in", query, location, limit);
}

async function fetchNaukriJobs(
  query: string,
  location: string,
  limit: number
): Promise<NormalizedJob[]> {
  const serp = await fetchSerpApiJobs("naukri", "site:naukri.com", query, location, limit);
  if (serp.length > 0) return serp;

  const params = new URLSearchParams({
    noOfResults: String(limit),
    urlType: "search_by_key_loc",
    searchType: "adv",
    keyword: query,
    location: location || "India",
    pageNo: "1",
  });

  try {
    const resp = await fetch(`https://www.naukri.com/jobapi/v3/search?${params.toString()}`, {
      headers: {
        "User-Agent":
          "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0.0.0 Safari/537.36",
        appid: "109",
        systemid: "Naukri",
        Accept: "application/json",
      },
      signal: AbortSignal.timeout(10000),
    });
    if (!resp.ok) return [];
    const data = (await resp.json()) as {
      jobDetails?: Array<{
        jobId?: string;
        title?: string;
        companyName?: string;
        jdURL?: string;
        jobDescription?: string;
        tagsAndSkills?: string;
        placeholders?: Array<{ type?: string; label?: string }>;
      }>;
    };

    const jobs: NormalizedJob[] = [];
    for (const item of (data.jobDetails || []).slice(0, limit)) {
      const title = (item.title || "").trim();
      const company = (item.companyName || "").trim();
      const jdUrl = (item.jdURL || "").trim();
      const applyUrl = jdUrl.startsWith("http")
        ? jdUrl
        : jdUrl
        ? `https://www.naukri.com${jdUrl}`
        : "";
      if (!title || !company || !applyUrl) continue;

      let loc = location || "India";
      let salary: string | null = null;
      for (const ph of item.placeholders || []) {
        if (ph.type === "location" && ph.label) loc = ph.label;
        if (ph.type === "salary" && ph.label) salary = ph.label;
      }

      const skills = item.tagsAndSkills ? `\nSkills: ${item.tagsAndSkills}` : "";
      const description = decodeHtmlEntities(item.jobDescription || title) + skills;

      jobs.push(
        buildNormalizedJob({
          external_id: item.jobId,
          source: "naukri",
          title,
          company,
          location: loc,
          salary_range: salary,
          description,
          apply_url: applyUrl,
        })
      );
    }
    return jobs;
  } catch {
    return [];
  }
}

async function fetchRemotiveJobs(
  searchTerm: string,
  limit = 20
): Promise<NormalizedJob[]> {
  try {
    const params = new URLSearchParams({
      search: searchTerm,
      limit: String(limit),
    });
    const resp = await fetch(`https://remotive.com/api/remote-jobs?${params.toString()}`, {
      signal: AbortSignal.timeout(10000),
    });
    if (!resp.ok) return [];
    const data = (await resp.json()) as {
      jobs?: Array<{
        id?: number;
        url?: string;
        title?: string;
        company_name?: string;
        candidate_required_location?: string;
        salary?: string;
        job_type?: string;
        publication_date?: string;
        description?: string;
        tags?: string[];
      }>;
    };

    const results: NormalizedJob[] = [];
    for (const item of (data.jobs || []).slice(0, limit)) {
      if (!item.title || !item.company_name || !item.url) continue;
      const tags = item.tags?.length ? `\nSkills: ${item.tags.join(", ")}` : "";
      results.push(
        buildNormalizedJob({
          external_id: item.id ? String(item.id) : undefined,
          source: "remotive",
          title: item.title,
          company: item.company_name,
          location: item.candidate_required_location || "Remote (Worldwide)",
          job_type: item.job_type || "Full-time",
          work_mode: "remote",
          salary_range: item.salary || null,
          description: decodeHtmlEntities(item.description || item.title) + tags,
          apply_url: item.url,
          posted_at: item.publication_date ? new Date(item.publication_date) : new Date(),
        })
      );
    }
    return results;
  } catch {
    return [];
  }
}

async function fetchArbeitnowJobs(limit = 150): Promise<NormalizedJob[]> {
  try {
    const resp = await fetch("https://www.arbeitnow.com/api/job-board-api", {
      signal: AbortSignal.timeout(10000),
    });
    if (!resp.ok) return [];
    const data = (await resp.json()) as {
      data?: Array<{
        slug?: string;
        title?: string;
        company_name?: string;
        location?: string;
        remote?: boolean;
        url?: string;
        tags?: string[];
        job_types?: string[];
        description?: string;
        created_at?: number;
      }>;
    };

    const results: NormalizedJob[] = [];
    for (const item of (data.data || []).slice(0, limit)) {
      if (!item.title || !item.company_name || !item.url) continue;
      const tags = item.tags?.length ? `\nSkills: ${item.tags.join(", ")}` : "";
      results.push(
        buildNormalizedJob({
          external_id: item.slug,
          source: "arbeitnow",
          title: item.title,
          company: item.company_name,
          location: item.location || (item.remote ? "Remote" : "Europe"),
          job_type: item.job_types?.[0] || "Full-time",
          work_mode: item.remote ? "remote" : undefined,
          description: decodeHtmlEntities(item.description || item.title) + tags,
          apply_url: item.url,
          posted_at: item.created_at ? new Date(item.created_at * 1000) : new Date(),
        })
      );
    }
    return results;
  } catch {
    return [];
  }
}

async function fetchHimalayasJobs(limit = 50): Promise<NormalizedJob[]> {
  try {
    const resp = await fetch(`https://himalayas.app/jobs/api?limit=${limit}`, {
      signal: AbortSignal.timeout(10000),
    });
    if (!resp.ok) return [];
    const data = (await resp.json()) as {
      jobs?: Array<{
        guid?: string;
        title?: string;
        companyName?: string;
        employmentType?: string;
        minSalary?: number | null;
        maxSalary?: number | null;
        currency?: string | null;
        locationRestrictions?: string[];
        categories?: string[];
        description?: string;
        excerpt?: string;
        pubDate?: number;
        applicationLink?: string;
      }>;
    };

    const results: NormalizedJob[] = [];
    for (const item of (data.jobs || []).slice(0, limit)) {
      const applyUrl = item.applicationLink || item.guid;
      if (!item.title || !item.companyName || !applyUrl) continue;
      const loc =
        item.locationRestrictions && item.locationRestrictions.length > 0
          ? item.locationRestrictions.join(", ")
          : "Remote (Worldwide)";
      let salary: string | null = null;
      if (item.minSalary && item.maxSalary) {
        salary = `${item.currency || "USD"} ${item.minSalary.toLocaleString()} - ${item.maxSalary.toLocaleString()}`;
      } else if (item.minSalary) {
        salary = `${item.currency || "USD"} ${item.minSalary.toLocaleString()}+`;
      }
      const cats = item.categories?.length ? `\nCategories: ${item.categories.join(", ")}` : "";

      results.push(
        buildNormalizedJob({
          external_id: item.guid,
          source: "himalayas",
          title: item.title,
          company: item.companyName,
          location: loc,
          job_type: item.employmentType || "Full-time",
          work_mode: "remote",
          salary_range: salary,
          description: decodeHtmlEntities(item.description || item.excerpt || item.title) + cats,
          apply_url: applyUrl,
          posted_at: item.pubDate ? new Date(item.pubDate * 1000) : new Date(),
        })
      );
    }
    return results;
  } catch {
    return [];
  }
}

async function fetchJobicyJobs(tag = "", count = 40): Promise<NormalizedJob[]> {
  try {
    const params = new URLSearchParams({ count: String(count) });
    if (tag) params.set("tag", tag.toLowerCase());
    const resp = await fetch(`https://jobicy.com/api/v2/remote-jobs?${params.toString()}`, {
      signal: AbortSignal.timeout(10000),
    });
    if (!resp.ok) return [];
    const data = (await resp.json()) as {
      jobs?: Array<{
        id?: number;
        url?: string;
        jobTitle?: string;
        companyName?: string;
        jobType?: string;
        jobGeo?: string;
        jobDescription?: string;
        jobExcerpt?: string;
        pubDate?: string;
        salaryMin?: number;
        salaryMax?: number;
        salaryCurrency?: string;
      }>;
    };

    const results: NormalizedJob[] = [];
    for (const item of (data.jobs || []).slice(0, count)) {
      if (!item.jobTitle || !item.companyName || !item.url) continue;
      let salary: string | null = null;
      if (item.salaryMin && item.salaryMax) {
        salary = `${item.salaryCurrency || "USD"} ${item.salaryMin.toLocaleString()} - ${item.salaryMax.toLocaleString()}`;
      }
      results.push(
        buildNormalizedJob({
          external_id: item.id ? String(item.id) : undefined,
          source: "jobicy",
          title: item.jobTitle,
          company: item.companyName,
          location: item.jobGeo || "Remote",
          job_type: item.jobType || "Full-time",
          work_mode: "remote",
          salary_range: salary,
          description: decodeHtmlEntities(item.jobDescription || item.jobExcerpt || item.jobTitle),
          apply_url: item.url,
          posted_at: item.pubDate ? new Date(item.pubDate) : new Date(),
        })
      );
    }
    return results;
  } catch {
    return [];
  }
}

function scoreCandidateRelevance(
  job: NormalizedJob,
  roles: string[],
  skills: string[],
  locations: string[]
): number {
  const titleLower = job.title.toLowerCase();
  const bodyLower = `${job.title}\n${job.description}`.toLowerCase();
  const locLower = job.location.toLowerCase();

  let score = 0;

  for (const role of roles) {
    const r = role.trim().toLowerCase();
    if (!r) continue;
    if (titleLower.includes(r)) {
      score += 15;
    } else {
      const words = r.split(/\s+/).filter((w) => w.length >= 3 && w !== "senior" && w !== "junior");
      const hits = words.filter((w) => titleLower.includes(w)).length;
      score += hits * 4;
    }
  }

  for (const skill of skills) {
    const s = skill.trim().toLowerCase();
    if (s.length < 2) continue;
    if (titleLower.includes(s)) score += 8;
    else if (bodyLower.includes(s)) score += 4;
  }

  for (const loc of locations) {
    const l = loc.trim().toLowerCase();
    if (!l) continue;
    if (locLower.includes(l) || locLower.includes("worldwide") || (l === "remote" && job.work_mode === "remote")) {
      score += 2;
    }
  }

  return score;
}

export async function fetchAcrossPlatforms(
  queries: string[],
  locations: string[],
  perPlatformLimit = 15,
  skills: string[] = []
): Promise<NormalizedJob[]> {
  const safeQueries = [...new Set(queries.map((q) => q.trim()).filter(Boolean))].slice(0, 3);
  const safeSkills = [...new Set(skills.map((s) => s.trim()).filter(Boolean))].slice(0, 4);
  const safeLocations = [...new Set(locations.map((l) => l.trim()).filter(Boolean))].slice(0, 2);

  const qList = safeQueries.length > 0 ? safeQueries : ["Software Engineer"];
  const lList = safeLocations.length > 0 ? safeLocations : ["Remote"];

  const tasks: Promise<NormalizedJob[]>[] = [];

  // LinkedIn, Indeed, Naukri (SerpAPI + public fallbacks)
  for (const q of qList.slice(0, 2)) {
    for (const l of lList.slice(0, 2)) {
      tasks.push(fetchLinkedInJobs(q, l, perPlatformLimit));
      tasks.push(fetchIndeedJobs(q, l, perPlatformLimit));
      tasks.push(fetchNaukriJobs(q, l, perPlatformLimit));
    }
  }

  // Remotive searches by target roles & top skills
  for (const term of [...qList.slice(0, 2), ...safeSkills.slice(0, 2)]) {
    tasks.push(fetchRemotiveJobs(term, 20));
  }

  // Jobicy searches by top skills + broad tech feed
  tasks.push(fetchJobicyJobs("", 40));
  for (const skill of safeSkills.slice(0, 2)) {
    tasks.push(fetchJobicyJobs(skill, 25));
  }

  // Himalayas & Arbeitnow broad tech feeds (filtered below by resume relevance)
  tasks.push(fetchHimalayasJobs(50));
  tasks.push(fetchArbeitnowJobs(200));

  const batches = await Promise.allSettled(tasks);
  const collected: NormalizedJob[] = [];
  for (const res of batches) {
    if (res.status === "fulfilled") {
      collected.push(...res.value);
    }
  }

  // Filter & prioritize jobs most relevant to the candidate's resume before embedding
  const scored = collected
    .map((job) => ({
      job,
      rel: scoreCandidateRelevance(job, qList, safeSkills, lList),
    }))
    .sort((a, b) => b.rel - a.rel);

  const relevant = scored.filter((item) => item.rel > 0).map((item) => item.job);
  return (relevant.length > 0 ? relevant : collected).slice(0, 80);
}

export async function persistDeduplicatedJobs(rawJobs: NormalizedJob[]): Promise<{
  fetched_count: number;
  new_jobs_inserted: number;
  deduplicated_count: number;
}> {
  const byHash = new Map<string, NormalizedJob>();
  const seenSources = new Map<string, string[]>();
  let inMemoryDups = 0;

  for (const job of rawJobs) {
    const existing = byHash.get(job.content_hash);
    if (!existing) {
      byHash.set(job.content_hash, job);
      seenSources.set(job.content_hash, [job.source]);
    } else {
      inMemoryDups += 1;
      const list = seenSources.get(job.content_hash)!;
      if (!list.includes(job.source)) list.push(job.source);
      if (job.description.length > existing.description.length) {
        byHash.set(job.content_hash, job);
      }
    }
  }

  const uniqueJobs = [...byHash.values()].slice(0, 35);
  if (uniqueJobs.length === 0) {
    return { fetched_count: 0, new_jobs_inserted: 0, deduplicated_count: 0 };
  }

  const hashes = uniqueJobs.map((j) => j.content_hash);
  const existingRows = await dbQuery<{ content_hash: string; also_seen_on: string[] }>(
    `SELECT content_hash, also_seen_on FROM jobs WHERE content_hash = ANY($1::varchar[])`,
    [hashes]
  );
  const existingMap = new Map(existingRows.rows.map((r) => [r.content_hash, r.also_seen_on || []]));

  const toInsert: Array<{ nj: NormalizedJob; sources: string[] }> = [];
  let dbDups = 0;

  for (const nj of uniqueJobs) {
    const sources = seenSources.get(nj.content_hash) || [nj.source];
    if (existingMap.has(nj.content_hash)) {
      dbDups += 1;
      const merged = [...new Set([...(existingMap.get(nj.content_hash) || []), ...sources])];
      await dbQuery(
        `UPDATE jobs SET also_seen_on = $1::jsonb WHERE content_hash = $2`,
        [JSON.stringify(merged), nj.content_hash]
      );
      continue;
    }
    toInsert.push({ nj, sources });
  }

  // Generate embeddings in parallel batches of 6 to fit comfortably in serverless limits
  let inserted = 0;
  const BATCH_SIZE = 6;
  for (let i = 0; i < toInsert.length; i += BATCH_SIZE) {
    const chunk = toInsert.slice(i, i + BATCH_SIZE);
    await Promise.all(
      chunk.map(async ({ nj, sources }) => {
        const embText = `Title: ${nj.title}\nCompany: ${nj.company}\nLocation: ${nj.location}\nWork Mode: ${nj.work_mode}\nDescription: ${nj.description.slice(0, 4000)}`;
        const emb = await generateEmbedding(embText);
        await dbQuery(
          `INSERT INTO jobs (
             id, source, external_id, content_hash, title, company, location,
             job_type, work_mode, description, apply_url, salary, also_seen_on,
             posted_at, embedding
           )
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13::jsonb, $14, $15::vector)
           ON CONFLICT (content_hash) DO NOTHING`,
          [
            crypto.randomUUID(),
            nj.source,
            nj.external_id,
            nj.content_hash,
            nj.title,
            nj.company,
            nj.location,
            nj.job_type,
            nj.work_mode,
            nj.description,
            nj.apply_url,
            nj.salary_range,
            JSON.stringify(sources),
            nj.posted_at.toISOString(),
            toPgVector(emb),
          ]
        );
        inserted += 1;
      })
    );
  }

  return {
    fetched_count: rawJobs.length,
    new_jobs_inserted: inserted,
    deduplicated_count: inMemoryDups + dbDups,
  };
}
