import crypto from "crypto";
import mammoth from "mammoth";
import { extractText } from "unpdf";
import type { ParsedResumeData } from "@/lib/types";

export const KNOWN_SKILLS = [
  "Python", "TypeScript", "JavaScript", "Java", "Go", "Rust", "C++", "C#", "SQL",
  "FastAPI", "Django", "Flask", "Node.js", "Express", "Next.js", "React", "Vue", "Angular",
  "Tailwind CSS", "PostgreSQL", "MySQL", "MongoDB", "Redis", "pgvector", "Elasticsearch",
  "Docker", "Kubernetes", "AWS", "GCP", "Azure", "Terraform", "CI/CD", "Git", "Linux",
  "Celery", "Kafka", "RabbitMQ", "GraphQL", "REST API", "gRPC", "Microservices",
  "PyTorch", "TensorFlow", "Scikit-learn", "LangChain", "OpenAI", "Gemini", "LLM", "NLP",
  "Pandas", "NumPy", "Spark", "Airflow", "Playwright", "Pytest", "Jest", "System Design",
  "Agile", "Leadership", "Communication",
];

const EMBEDDING_DIM = Number(process.env.EMBEDDING_DIMENSION || "768");

function l2Normalize(vec: number[]): number[] {
  const norm = Math.sqrt(vec.reduce((acc, v) => acc + v * v, 0));
  if (norm === 0) return vec;
  return vec.map((v) => v / norm);
}

function deterministicLocalEmbedding(text: string, dim = EMBEDDING_DIM): number[] {
  const vec = new Array<number>(dim).fill(0);
  const tokens = text.toLowerCase().match(/[a-z0-9+#.]{2,}/g) || [];
  if (tokens.length === 0) {
    vec[0] = 1;
    return vec;
  }
  for (const token of tokens) {
    const digest = crypto.createHash("sha256").update(token).digest();
    const idx = digest.readUInt32BE(0) % dim;
    const sign = digest[4] % 2 === 0 ? 1 : -1;
    vec[idx] += sign;
  }
  return l2Normalize(vec);
}

export async function generateEmbedding(text: string): Promise<number[]> {
  const cleaned = (text || "").trim();
  if (!cleaned) {
    return new Array<number>(EMBEDDING_DIM).fill(0);
  }

  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) {
    return deterministicLocalEmbedding(cleaned, EMBEDDING_DIM);
  }

  const preferredModel = process.env.GEMINI_EMBEDDING_MODEL?.trim();
  const candidates = [
    ...(preferredModel ? [preferredModel] : []),
    "gemini-embedding-001",
    "text-embedding-004",
  ].filter((v, idx, arr) => arr.indexOf(v) === idx);

  for (const model of candidates) {
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:embedContent?key=${encodeURIComponent(apiKey)}`;
    try {
      const resp = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          model: `models/${model}`,
          content: { parts: [{ text: cleaned.slice(0, 12000) }] },
          taskType: "SEMANTIC_SIMILARITY",
          outputDimensionality: EMBEDDING_DIM,
        }),
      });
      if (!resp.ok) {
        const body = await resp.text();
        console.warn(`Gemini embedContent (${model}) HTTP ${resp.status}: ${body.slice(0, 200)}`);
        continue;
      }
      const data = (await resp.json()) as { embedding?: { values?: number[] } };
      const values = data.embedding?.values;
      if (Array.isArray(values) && values.length === EMBEDDING_DIM) {
        return l2Normalize(values);
      }
    } catch (err) {
      console.warn(`Gemini embedding (${model}) error:`, err);
    }
  }

  console.error("All Gemini embedding models failed; using deterministic fallback.");
  return deterministicLocalEmbedding(cleaned, EMBEDDING_DIM);
}

export async function extractResumeText(
  buffer: Buffer,
  filename: string
): Promise<string> {
  const lower = filename.toLowerCase();
  if (lower.endsWith(".pdf")) {
    const result = await extractText(new Uint8Array(buffer), { mergePages: true });
    return (result.text || "").trim();
  }
  if (lower.endsWith(".docx")) {
    const result = await mammoth.extractRawText({ buffer });
    return (result.value || "").trim();
  }
  throw new Error("Unsupported file format. Only .pdf and .docx are allowed.");
}

function escapeRegExp(val: string): string {
  return val.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function fallbackParseResume(rawText: string): ParsedResumeData {
  const emailMatch = rawText.match(/[\w.+-]+@[\w-]+\.[\w.-]+/);
  const phoneMatch = rawText.match(/(\+?\d[\d\s\-()]{8,16}\d)/);
  const expMatch = rawText.match(/(\d+(?:\.\d+)?)\+?\s*(?:years?|yrs?)\s+(?:of\s+)?experience/i);

  const lines = rawText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  const fullName = lines[0] && lines[0].split(/\s+/).length <= 5 ? lines[0].slice(0, 80) : "";

  const lowered = rawText.toLowerCase();
  const skills = KNOWN_SKILLS.filter((skill) =>
    new RegExp(`(?<![a-z0-9])${escapeRegExp(skill.toLowerCase())}(?![a-z0-9])`).test(lowered)
  );

  const roleCandidates = [
    "Software Engineer",
    "Backend Engineer",
    "Frontend Engineer",
    "Full Stack Engineer",
    "Data Scientist",
    "Machine Learning Engineer",
    "DevOps Engineer",
    "Product Manager",
    "AI Engineer",
  ];
  const matchedRoles = roleCandidates.filter((r) => lowered.includes(r.toLowerCase()));
  const target_roles = matchedRoles.length > 0 ? matchedRoles : ["Software Engineer"];

  const locCandidates = [
    "Bengaluru",
    "Bangalore",
    "Mumbai",
    "Hyderabad",
    "Pune",
    "Remote",
    "Hybrid",
    "Delhi",
    "San Francisco",
    "New York",
  ];
  const matchedLocs = locCandidates.filter((l) => lowered.includes(l.toLowerCase()));
  const preferred_locations = matchedLocs.length > 0 ? matchedLocs : ["Remote"];

  return {
    full_name: fullName,
    email: emailMatch ? emailMatch[0] : "",
    phone: phoneMatch ? phoneMatch[0].trim() : "",
    target_roles,
    skills,
    experience_years: expMatch ? Number(expMatch[1]) : 0,
    education: [],
    preferred_locations,
    summary: lines.slice(0, 4).join(" ").slice(0, 350),
  };
}

export async function parseResumeWithGemini(
  rawText: string,
  pdfBuffer?: Buffer
): Promise<ParsedResumeData> {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) {
    if (!rawText.trim()) {
      throw new Error("Could not extract readable text from resume.");
    }
    return fallbackParseResume(rawText);
  }

  const preferredModel = process.env.GEMINI_PARSER_MODEL?.trim();
  const candidates = [
    ...(preferredModel ? [preferredModel] : []),
    "gemini-3.5-flash-lite",
    "gemini-3.5-flash",
    "gemini-flash-latest",
    "gemini-2.5-flash",
  ].filter((v, idx, arr) => arr.indexOf(v) === idx);

  const instruction =
    "You are an expert technical recruiter and ATS parser. Extract structured candidate details " +
    "from the resume into valid JSON. Deduplicate skills, infer 2 to 5 realistic target_roles, " +
    "estimate total years of professional experience as a number, and write a concise 2-3 sentence " +
    "professional bio in summary.";

  const parts: Array<Record<string, unknown>> = [{ text: instruction }];
  if (rawText.trim()) {
    parts.push({ text: `RESUME TEXT:\n${rawText.slice(0, 20000)}` });
  } else if (pdfBuffer) {
    parts.push({
      inlineData: {
        mimeType: "application/pdf",
        data: pdfBuffer.toString("base64"),
      },
    });
  } else {
    throw new Error("Resume contains no readable content.");
  }

  for (const model of candidates) {
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(apiKey)}`;
    try {
      const resp = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          contents: [{ role: "user", parts }],
          generationConfig: {
            temperature: 0.1,
            responseMimeType: "application/json",
            responseSchema: {
              type: "OBJECT",
              properties: {
                full_name: { type: "STRING" },
                email: { type: "STRING" },
                phone: { type: "STRING" },
                target_roles: { type: "ARRAY", items: { type: "STRING" } },
                skills: { type: "ARRAY", items: { type: "STRING" } },
                experience_years: { type: "NUMBER" },
                education: {
                  type: "ARRAY",
                  items: {
                    type: "OBJECT",
                    properties: {
                      degree: { type: "STRING" },
                      institution: { type: "STRING" },
                      year: { type: "STRING" },
                    },
                  },
                },
                preferred_locations: { type: "ARRAY", items: { type: "STRING" } },
                summary: { type: "STRING" },
              },
              required: [
                "full_name",
                "email",
                "phone",
                "target_roles",
                "skills",
                "experience_years",
                "education",
                "preferred_locations",
                "summary",
              ],
            },
          },
        }),
      });

      if (!resp.ok) {
        const body = await resp.text();
        console.warn(`Gemini generateContent (${model}) HTTP ${resp.status}: ${body.slice(0, 200)}`);
        continue;
      }

      const payload = (await resp.json()) as {
        candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
      };
      const jsonText = payload.candidates?.[0]?.content?.parts?.[0]?.text;
      if (!jsonText) {
        console.warn(`Empty response from Gemini (${model})`);
        continue;
      }
      const parsed = JSON.parse(jsonText) as Partial<ParsedResumeData>;
      return {
        full_name: parsed.full_name || "",
        email: parsed.email || "",
        phone: parsed.phone || "",
        target_roles: Array.isArray(parsed.target_roles) && parsed.target_roles.length > 0
          ? parsed.target_roles
          : ["Software Engineer"],
        skills: Array.isArray(parsed.skills) ? parsed.skills : [],
        experience_years: Number(parsed.experience_years) || 0,
        education: Array.isArray(parsed.education) ? parsed.education : [],
        preferred_locations: Array.isArray(parsed.preferred_locations) && parsed.preferred_locations.length > 0
          ? parsed.preferred_locations
          : ["Remote"],
        summary: parsed.summary || "",
      };
    } catch (err) {
      console.warn(`Gemini resume parse (${model}) error:`, err);
    }
  }

  console.error("All Gemini parser models failed, falling back to heuristic parser.");
  if (!rawText.trim()) {
    throw new Error("Failed to parse scanned PDF with Gemini.");
  }
  return fallbackParseResume(rawText);
}

export function buildProfileEmbeddingText(
  parsed: ParsedResumeData,
  rawText = ""
): string {
  const eduText = (parsed.education || [])
    .map((e) => `${e.degree || ""} ${e.institution || ""} ${e.year || ""}`.trim())
    .filter(Boolean)
    .join("; ");

  const parts = [
    `Target Roles: ${(parsed.target_roles || []).join(", ")}`,
    `Skills: ${(parsed.skills || []).join(", ")}`,
    `Experience Years: ${parsed.experience_years || 0}`,
    `Preferred Locations: ${(parsed.preferred_locations || []).join(", ")}`,
    `Summary: ${parsed.summary || ""}`,
  ];
  if (eduText) parts.push(`Education: ${eduText}`);
  if (rawText) parts.push(`Background: ${rawText.slice(0, 2500)}`);
  return parts.join("\n");
}

export async function generateProfileEmbedding(
  parsed: ParsedResumeData,
  rawText = ""
): Promise<number[]> {
  return generateEmbedding(buildProfileEmbeddingText(parsed, rawText));
}
