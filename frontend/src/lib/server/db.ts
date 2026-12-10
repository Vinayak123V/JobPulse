import { Pool, type QueryResult, type QueryResultRow } from "pg";

declare global {
  // eslint-disable-next-line no-var
  var __jobpulsePgPool: Pool | undefined;
  // eslint-disable-next-line no-var
  var __jobpulseSchemaReady: Promise<void> | undefined;
}

function getDatabaseUrl(): string {
  const raw = (
    process.env.DATABASE_URL ||
    process.env.POSTGRES_URL ||
    "postgresql://jobpulse:jobpulse_secret@127.0.0.1:5432/jobpulse"
  )
    .trim()
    .replace(/^["']|["']$/g, "");

  return raw
    .replace(/^postgresql\+asyncpg:\/\//, "postgresql://")
    .replace(/^postgresql\+psycopg:\/\//, "postgresql://")
    .replace(/^postgres:\/\//, "postgresql://");
}

export function getDbDiagnostics(): { host: string; port: string; user: string } {
  try {
    const parsed = new URL(getDatabaseUrl());
    return {
      host: parsed.hostname,
      port: parsed.port || "5432",
      user: decodeURIComponent(parsed.username),
    };
  } catch {
    return { host: "invalid-url", port: "", user: "" };
  }
}

function shouldUseSsl(connectionString: string): boolean {
  const lower = connectionString.toLowerCase();
  if (lower.includes("@localhost") || lower.includes("@127.0.0.1") || lower.includes("@postgres:")) {
    return lower.includes("sslmode=require") || lower.includes("ssl=true");
  }
  return !lower.includes("sslmode=disable");
}

export function getPool(): Pool {
  if (!globalThis.__jobpulsePgPool) {
    const connectionString = getDatabaseUrl();
    globalThis.__jobpulsePgPool = new Pool({
      connectionString,
      ssl: shouldUseSsl(connectionString) ? { rejectUnauthorized: false } : undefined,
      max: 10,
      idleTimeoutMillis: 30000,
    });
  }
  return globalThis.__jobpulsePgPool;
}

export async function ensureSchema(): Promise<void> {
  if (!globalThis.__jobpulseSchemaReady) {
    globalThis.__jobpulseSchemaReady = (async () => {
      const pool = getPool();
      const client = await pool.connect();
      try {
        await client.query(`CREATE EXTENSION IF NOT EXISTS vector`);

        await client.query(`
          CREATE TABLE IF NOT EXISTS users (
            id UUID PRIMARY KEY,
            email VARCHAR(255) NOT NULL UNIQUE,
            password_hash VARCHAR(255) NOT NULL,
            full_name VARCHAR(255) NOT NULL,
            created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
          );
          CREATE INDEX IF NOT EXISTS ix_users_email ON users (email);

          CREATE TABLE IF NOT EXISTS password_reset_tokens (
            id UUID PRIMARY KEY,
            user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
            token_hash VARCHAR(128) NOT NULL UNIQUE,
            expires_at TIMESTAMPTZ NOT NULL,
            used_at TIMESTAMPTZ,
            created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
          );
          CREATE INDEX IF NOT EXISTS ix_password_reset_tokens_user_id ON password_reset_tokens (user_id);

          CREATE TABLE IF NOT EXISTS resumes (
            id UUID PRIMARY KEY,
            user_id UUID NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
            file_url VARCHAR(512) NOT NULL,
            file_name VARCHAR(255) NOT NULL DEFAULT 'resume.pdf',
            raw_text TEXT NOT NULL,
            parsed_data JSONB NOT NULL DEFAULT '{}'::jsonb,
            embedding vector(768),
            updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
          );
          CREATE INDEX IF NOT EXISTS ix_resumes_embedding_hnsw
            ON resumes USING hnsw (embedding vector_cosine_ops) WITH (m = 16, ef_construction = 64);

          CREATE TABLE IF NOT EXISTS jobs (
            id UUID PRIMARY KEY,
            source VARCHAR(32) NOT NULL,
            external_id VARCHAR(255) NOT NULL,
            content_hash VARCHAR(64) NOT NULL UNIQUE,
            title VARCHAR(512) NOT NULL,
            company VARCHAR(255) NOT NULL,
            location VARCHAR(255) NOT NULL DEFAULT 'Remote',
            job_type VARCHAR(64),
            work_mode VARCHAR(32) NOT NULL DEFAULT 'onsite',
            description TEXT NOT NULL,
            apply_url VARCHAR(1024) NOT NULL,
            salary VARCHAR(255),
            also_seen_on JSONB NOT NULL DEFAULT '[]'::jsonb,
            posted_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
            embedding vector(768),
            created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
          );
          ALTER TABLE jobs DROP CONSTRAINT IF EXISTS ck_jobs_source;
          ALTER TABLE jobs DROP CONSTRAINT IF EXISTS jobs_source_check;
          ALTER TABLE jobs ADD CONSTRAINT ck_jobs_source
            CHECK (source IN ('linkedin', 'indeed', 'naukri', 'remotive', 'arbeitnow', 'himalayas', 'jobicy'));
          CREATE INDEX IF NOT EXISTS ix_jobs_source ON jobs (source);
          CREATE INDEX IF NOT EXISTS ix_jobs_company ON jobs (company);
          CREATE INDEX IF NOT EXISTS ix_jobs_posted_at ON jobs (posted_at);
          CREATE INDEX IF NOT EXISTS ix_jobs_embedding_hnsw
            ON jobs USING hnsw (embedding vector_cosine_ops) WITH (m = 16, ef_construction = 64);

          CREATE TABLE IF NOT EXISTS user_job_matches (
            id UUID PRIMARY KEY,
            user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
            job_id UUID NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
            match_score DOUBLE PRECISION NOT NULL,
            semantic_score DOUBLE PRECISION NOT NULL DEFAULT 0,
            skill_score DOUBLE PRECISION NOT NULL DEFAULT 0,
            matched_skills JSONB NOT NULL DEFAULT '[]'::jsonb,
            missing_skills JSONB NOT NULL DEFAULT '[]'::jsonb,
            status VARCHAR(32) NOT NULL DEFAULT 'new' CHECK (status IN ('new', 'saved', 'applied', 'dismissed')),
            notified_at TIMESTAMPTZ,
            created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
            CONSTRAINT uq_user_job_match UNIQUE (user_id, job_id)
          );
          CREATE INDEX IF NOT EXISTS ix_user_job_matches_user_id ON user_job_matches (user_id);
          CREATE INDEX IF NOT EXISTS ix_user_job_matches_job_id ON user_job_matches (job_id);
          CREATE INDEX IF NOT EXISTS ix_user_job_matches_match_score ON user_job_matches (match_score);
          CREATE INDEX IF NOT EXISTS ix_user_job_matches_status ON user_job_matches (status);

          CREATE TABLE IF NOT EXISTS alert_preferences (
            user_id UUID PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
            email_enabled BOOLEAN NOT NULL DEFAULT TRUE,
            telegram_chat_id VARCHAR(64),
            frequency VARCHAR(32) NOT NULL DEFAULT 'daily_digest' CHECK (frequency IN ('instant', 'daily_digest', 'weekly')),
            min_match_score INTEGER NOT NULL DEFAULT 70 CHECK (min_match_score >= 0 AND min_match_score <= 100),
            preferred_locations JSONB NOT NULL DEFAULT '[]'::jsonb,
            expected_salary_min INTEGER,
            expected_salary_max INTEGER,
            work_mode VARCHAR(32) NOT NULL DEFAULT 'any',
            updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
          );

          CREATE TABLE IF NOT EXISTS notification_logs (
            id UUID PRIMARY KEY,
            user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
            job_id UUID NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
            channel VARCHAR(32) NOT NULL,
            status VARCHAR(32) NOT NULL DEFAULT 'sent',
            error_message TEXT,
            sent_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
            CONSTRAINT uq_notification_user_job_channel UNIQUE (user_id, job_id, channel)
          );
          CREATE INDEX IF NOT EXISTS ix_notification_logs_user_id ON notification_logs (user_id);
          CREATE INDEX IF NOT EXISTS ix_notification_logs_job_id ON notification_logs (job_id);
        `);
      } finally {
        client.release();
      }
    })().catch((err) => {
      globalThis.__jobpulseSchemaReady = undefined;
      throw err;
    });
  }
  await globalThis.__jobpulseSchemaReady;
}

export async function dbQuery<T extends QueryResultRow = QueryResultRow>(
  text: string,
  params: unknown[] = []
): Promise<QueryResult<T>> {
  await ensureSchema();
  return getPool().query<T>(text, params);
}

export function toPgVector(vector: number[]): string {
  return `[${vector.join(",")}]`;
}
