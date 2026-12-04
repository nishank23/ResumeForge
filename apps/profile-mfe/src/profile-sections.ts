import {
  MAX_CERTIFICATIONS,
  MAX_EDUCATIONS,
  MAX_EXPERIENCES,
  MAX_PROJECTS,
  MAX_SKILLS,
  certificationAddedSchema,
  certificationCreateSchema,
  certificationListSchema,
  educationAddedSchema,
  educationCreateSchema,
  educationListSchema,
  editorDocumentSchema,
  experienceAddedSchema,
  experienceCreateSchema,
  experienceListSchema,
  projectAddedSchema,
  projectCreateSchema,
  projectListSchema,
  skillAddedSchema,
  skillCreateSchema,
  skillListSchema,
  type RichDocument,
} from "@resume-forge/shared-types";

/** Master-profile sections: professional facts only. Contacts and identity stay out. */
export type SectionKind =
  "experience" | "education" | "skills" | "projects" | "certifications";
export type FieldType =
  "text" | "textarea" | "date" | "lines" | "list" | "checkbox" | "url";
export interface FieldDef {
  name: string;
  label: string;
  type: FieldType;
  required?: boolean;
  max: number;
  hint?: string;
}
export type SectionValues = Record<string, string | boolean>;
export type SectionEntry = { id: string } & Record<string, unknown>;
type Schema = {
  parse: (value: unknown) => unknown;
  safeParse: (value: unknown) =>
    | { success: true; data: unknown }
    | {
        success: false;
        error: {
          issues: {
            path: (string | number)[];
            code: string;
            message: string;
          }[];
        };
      };
};
export interface SectionDef {
  kind: SectionKind;
  label: string;
  item: string;
  limit: number;
  fields: FieldDef[];
  /** Fields that identify the same fact, for duplicate detection on import. */
  identity: string[];
  heading: (entry: Record<string, unknown>) => string;
  detail: (entry: Record<string, unknown>) => string;
  create: Schema;
  list: Schema;
  added: Schema;
  defaults?: SectionValues;
}

const DATE_HINT = "YYYY or YYYY-MM";
const text = (value: unknown) => (typeof value === "string" ? value : "");
const span = (start: unknown, end: unknown, current = false) =>
  [text(start), current ? "Present" : text(end)].filter(Boolean).join(" – ");

export const SECTIONS: SectionDef[] = [
  {
    kind: "experience",
    limit: MAX_EXPERIENCES,
    label: "Experience",
    item: "role",
    identity: ["title", "company"],
    fields: [
      {
        name: "title",
        label: "Job title",
        type: "text",
        required: true,
        max: 200,
      },
      {
        name: "company",
        label: "Company or organization",
        type: "text",
        required: true,
        max: 200,
      },
      { name: "location", label: "Location", type: "text", max: 200 },
      {
        name: "startDate",
        label: "Start",
        type: "date",
        max: 7,
        hint: DATE_HINT,
      },
      { name: "endDate", label: "End", type: "date", max: 7, hint: DATE_HINT },
      {
        name: "isCurrent",
        label: "I currently work here",
        type: "checkbox",
        max: 0,
      },
      {
        name: "bulletPoints",
        label: "What you did",
        type: "lines",
        max: 1000,
        hint: "One fact per line, up to 20. Only facts you can support.",
      },
    ],
    heading: (e) =>
      [text(e.title), text(e.company)].filter(Boolean).join(" · "),
    detail: (e) => span(e.startDate, e.endDate, e.isCurrent === true),
    create: experienceCreateSchema,
    list: experienceListSchema,
    added: experienceAddedSchema,
  },
  {
    kind: "education",
    limit: MAX_EDUCATIONS,
    label: "Education",
    item: "education",
    identity: ["institution", "degree"],
    fields: [
      {
        name: "institution",
        label: "Institution",
        type: "text",
        required: true,
        max: 200,
      },
      {
        name: "degree",
        label: "Degree",
        type: "text",
        required: true,
        max: 200,
      },
      {
        name: "fieldOfStudy",
        label: "Field of study",
        type: "text",
        required: true,
        max: 200,
      },
      {
        name: "startDate",
        label: "Start",
        type: "date",
        max: 7,
        hint: DATE_HINT,
      },
      { name: "endDate", label: "End", type: "date", max: 7, hint: DATE_HINT },
      { name: "gpa", label: "Grade", type: "text", max: 50 },
      { name: "description", label: "Notes", type: "textarea", max: 1000 },
    ],
    heading: (e) =>
      [text(e.degree), text(e.institution)].filter(Boolean).join(" · "),
    detail: (e) =>
      [text(e.fieldOfStudy), span(e.startDate, e.endDate)]
        .filter(Boolean)
        .join(" · "),
    create: educationCreateSchema,
    list: educationListSchema,
    added: educationAddedSchema,
  },
  {
    kind: "skills",
    limit: MAX_SKILLS,
    label: "Skills",
    item: "skill",
    identity: ["name"],
    fields: [
      { name: "name", label: "Skill", type: "text", required: true, max: 100 },
      {
        name: "category",
        label: "Group",
        type: "text",
        required: true,
        max: 100,
      },
      {
        name: "proficiency",
        label: "Level",
        type: "text",
        required: true,
        max: 50,
        hint: "For example: working knowledge, advanced, not stated.",
      },
    ],
    heading: (e) => text(e.name),
    detail: (e) =>
      [text(e.category), text(e.proficiency)].filter(Boolean).join(" · "),
    create: skillCreateSchema,
    list: skillListSchema,
    added: skillAddedSchema,
    defaults: { category: "General", proficiency: "Not stated" },
  },
  {
    kind: "projects",
    limit: MAX_PROJECTS,
    label: "Projects",
    item: "project",
    identity: ["name"],
    fields: [
      {
        name: "name",
        label: "Project name",
        type: "text",
        required: true,
        max: 200,
      },
      {
        name: "description",
        label: "Description",
        type: "textarea",
        required: true,
        max: 2000,
      },
      { name: "url", label: "Link", type: "url", max: 500 },
      {
        name: "technologies",
        label: "Technologies",
        type: "list",
        max: 50,
        hint: "Separate with commas, up to 30.",
      },
      {
        name: "startDate",
        label: "Start",
        type: "date",
        max: 7,
        hint: DATE_HINT,
      },
      { name: "endDate", label: "End", type: "date", max: 7, hint: DATE_HINT },
    ],
    heading: (e) => text(e.name),
    detail: (e) =>
      [
        Array.isArray(e.technologies) ? e.technologies.join(", ") : "",
        span(e.startDate, e.endDate),
      ]
        .filter(Boolean)
        .join(" · "),
    create: projectCreateSchema,
    list: projectListSchema,
    added: projectAddedSchema,
  },
  {
    kind: "certifications",
    limit: MAX_CERTIFICATIONS,
    label: "Certifications",
    item: "certification",
    identity: ["name", "issuer"],
    fields: [
      {
        name: "name",
        label: "Certification",
        type: "text",
        required: true,
        max: 200,
      },
      {
        name: "issuer",
        label: "Issuer",
        type: "text",
        required: true,
        max: 200,
      },
      {
        name: "issueDate",
        label: "Issued",
        type: "date",
        max: 7,
        hint: DATE_HINT,
      },
      {
        name: "expiryDate",
        label: "Expires",
        type: "date",
        max: 7,
        hint: DATE_HINT,
      },
      {
        name: "credentialUrl",
        label: "Credential link",
        type: "url",
        max: 500,
      },
    ],
    heading: (e) => [text(e.name), text(e.issuer)].filter(Boolean).join(" · "),
    detail: (e) => span(e.issueDate, e.expiryDate),
    create: certificationCreateSchema,
    list: certificationListSchema,
    added: certificationAddedSchema,
  },
];
export const sectionDef = (kind: SectionKind): SectionDef => {
  const def = SECTIONS.find((section) => section.kind === kind);
  if (!def) throw new Error("Unknown section");
  return def;
};

/** Form values for an entry (or blank defaults). */
export function toValues(
  def: SectionDef,
  entry?: Record<string, unknown>,
): SectionValues {
  return Object.fromEntries(
    def.fields.map((field): [string, string | boolean] => {
      const value = entry?.[field.name];
      if (field.type === "checkbox") return [field.name, value === true];
      if (field.type === "lines")
        return [field.name, Array.isArray(value) ? value.join("\n") : ""];
      if (field.type === "list")
        return [field.name, Array.isArray(value) ? value.join(", ") : ""];
      return [
        field.name,
        typeof value === "string" ? value : text(def.defaults?.[field.name]),
      ];
    }),
  );
}

/** API payload from form values; empty optional fields become null. */
export function fromValues(
  def: SectionDef,
  values: SectionValues,
): Record<string, unknown> {
  return Object.fromEntries(
    def.fields.map((field): [string, unknown] => {
      const value = values[field.name];
      if (field.type === "checkbox") return [field.name, value === true];
      const raw = typeof value === "string" ? value : "";
      if (field.type === "lines")
        return [
          field.name,
          raw
            .split("\n")
            .map((line) => line.trim())
            .filter(Boolean),
        ];
      if (field.type === "list")
        return [
          field.name,
          raw
            .split(",")
            .map((item) => item.trim())
            .filter(Boolean),
        ];
      const trimmed = raw.trim();
      return [field.name, trimmed || field.required ? trimmed : null];
    }),
  );
}

/** Field-level messages from the shared create schema; nothing is sent while any remain. */
export function validate(
  def: SectionDef,
  payload: Record<string, unknown>,
): Record<string, string> {
  const result = def.create.safeParse({ ...payload, expectedRevision: 1 });
  if (result.success) return {};
  const errors: Record<string, string> = {};
  const dateFields = def.fields.filter((field) => field.type === "date");
  for (const issue of result.error.issues) {
    const name = typeof issue.path[0] === "string" ? issue.path[0] : "";
    const field = def.fields.find((f) => f.name === name);
    if (!field) {
      // Cross-field date rule: an end needs a start and cannot precede it; current roles have no end.
      const target = dateFields.at(-1)?.name ?? def.fields[0]?.name ?? "";
      errors[target] ??=
        def.kind === "experience" &&
        payload.isCurrent === true &&
        payload.endDate
          ? "Clear the end date for a current role."
          : "Add a start date, and use an end date on or after it.";
      continue;
    }
    errors[name] ??=
      field.type === "date"
        ? `Use ${DATE_HINT}.`
        : field.type === "url"
          ? "Use a full https:// link."
          : field.type === "lines" && issue.path.length === 1
            ? "Use up to 20 lines."
            : field.type === "list" && issue.path.length === 1
              ? "Use up to 30 items."
              : issue.code === "too_small"
                ? `Enter ${field.label.toLowerCase()}.`
                : issue.code === "too_big"
                  ? `Use ${String(field.max)} characters or fewer${field.type === "lines" || field.type === "list" ? " per item" : ""}.`
                  : `Check ${field.label.toLowerCase()}.`;
  }
  return errors;
}

export type SectionRequest = (
  path: string,
  options?: RequestInit,
) => Promise<Response>;
export class SectionApiError extends Error {
  readonly code: string;
  constructor(code: string) {
    super("Profile section request failed");
    this.code = code;
  }
}
export interface SectionList {
  revision: number;
  entries: SectionEntry[];
}

async function callJson(
  request: SectionRequest,
  workspaceId: string,
  path: string,
  options: RequestInit = {},
): Promise<unknown> {
  const headers = new Headers(options.headers);
  headers.set("X-Workspace-Id", workspaceId);
  if (options.body) headers.set("Content-Type", "application/json");
  let response: Response;
  try {
    response = await request(path, { ...options, headers });
  } catch (error) {
    if (error instanceof DOMException && error.name === "AbortError")
      throw error;
    throw new SectionApiError("unavailable");
  }
  const body: unknown = await response.json().catch(() => null);
  const record =
    body && typeof body === "object" ? (body as Record<string, unknown>) : {};
  if (!response.ok) {
    const error = record.error as { code?: unknown } | undefined;
    throw new SectionApiError(
      typeof error?.code === "string" ? error.code : "unavailable",
    );
  }
  return record.data;
}

export function createSectionClient(
  request: SectionRequest,
  workspaceId: string,
) {
  const call = (path: string, options?: RequestInit) =>
    callJson(request, workspaceId, `/api/v1/profile/${path}`, options);
  type Saved = { revision: number; entry: SectionEntry };
  const parse = (schema: Schema, value: unknown): unknown => {
    const result = schema.safeParse(value);
    if (!result.success) throw new SectionApiError("unavailable");
    return result.data;
  };
  return {
    list: async (kind: SectionKind, signal?: AbortSignal) =>
      parse(sectionDef(kind).list, await call(kind, { signal })) as SectionList,
    add: async (
      kind: SectionKind,
      payload: Record<string, unknown>,
      revision: number,
    ) =>
      parse(
        sectionDef(kind).added,
        await call(kind, {
          method: "POST",
          body: JSON.stringify({ ...payload, expectedRevision: revision }),
        }),
      ) as Saved,
    update: async (
      kind: SectionKind,
      id: string,
      payload: Record<string, unknown>,
      revision: number,
    ) =>
      parse(
        sectionDef(kind).added,
        await call(`${kind}/${encodeURIComponent(id)}`, {
          method: "PUT",
          body: JSON.stringify({ ...payload, expectedRevision: revision }),
        }),
      ) as Saved,
    remove: async (kind: SectionKind, id: string, revision: number) => {
      const data = await call(`${kind}/${encodeURIComponent(id)}`, {
        method: "DELETE",
        body: JSON.stringify({ expectedRevision: revision }),
      });
      const result = data as {
        revision?: unknown;
        deletedEntryId?: unknown;
      } | null;
      if (
        !result ||
        result.deletedEntryId !== id ||
        typeof result.revision !== "number" ||
        !Number.isInteger(result.revision) ||
        result.revision < 1
      )
        throw new SectionApiError("unavailable");
      return { revision: result.revision };
    },
  };
}
export type SectionClient = ReturnType<typeof createSectionClient>;

// ── Import and export ─────────────────────────────────────────────────

export interface ImportCandidate {
  key: string;
  kind: SectionKind;
  payload: Record<string, unknown>;
  heading: string;
  detail: string;
  /** Why it cannot be added as is (a required fact is missing). */
  problem?: string;
  duplicate: boolean;
}

const norm = (value: unknown) =>
  (typeof value === "string" ? value : "")
    .trim()
    .toLocaleLowerCase()
    .replace(/\s+/g, " ");
const identityKey = (def: SectionDef, payload: Record<string, unknown>) =>
  def.identity.map((name) => norm(payload[name])).join("|");

function candidate(
  def: SectionDef,
  payload: Record<string, unknown>,
  existing: Record<SectionKind, SectionEntry[]>,
  index: number,
): ImportCandidate {
  const errors = validate(def, payload);
  const first = def.fields.find((field) => errors[field.name]);
  const key = identityKey(def, payload);
  return {
    key: `${def.kind}-${String(index)}`,
    kind: def.kind,
    payload,
    heading: def.heading(payload) || `Untitled ${def.item}`,
    detail: def.detail(payload),
    ...(first
      ? {
          problem: payload[first.name]
            ? `${first.label}: ${errors[first.name] ?? ""}`
            : `Missing ${first.label.toLowerCase()}`,
        }
      : {}),
    duplicate: existing[def.kind].some(
      (entry) => identityKey(def, entry) === key,
    ),
  };
}

function dateOf(year: string, month: string): string | null {
  if (!/^\d{4}$/.test(year)) return null;
  return month ? `${year}-${month.padStart(2, "0")}` : year;
}

function plain(doc: RichDocument): string[] {
  const lines: string[] = [];
  const walk = (blocks: typeof doc.content) => {
    for (const block of blocks) {
      if (block.type === "bulletList")
        for (const item of block.content) walk(item.content);
      else {
        const line = (block.content ?? [])
          .map((node) => (node.type === "text" ? node.text : " "))
          .join("")
          .trim();
        if (line) lines.push(line);
      }
    }
  };
  walk(doc.content);
  return lines;
}

/** Visible facts from a saved resume, mapped to profile sections. Nothing is inferred or added. */
export function candidatesFromResume(
  content: unknown,
  existing: Record<SectionKind, SectionEntry[]>,
): ImportCandidate[] {
  const record =
    content && typeof content === "object"
      ? (content as Record<string, unknown>)
      : {};
  const parsed = editorDocumentSchema.safeParse(record.editorDraft);
  if (!parsed.success) return [];
  const out: ImportCandidate[] = [];
  const push = (kind: SectionKind, payload: Record<string, unknown>) =>
    out.push(candidate(sectionDef(kind), payload, existing, out.length));
  for (const section of parsed.data.sections) {
    if (section.hidden) continue;
    for (const e of section.entries.filter((entry) => !entry.hidden)) {
      const d = e.dates;
      const start = dateOf(d.startYear, d.yearOnly ? "" : d.startMonth);
      const end = d.current
        ? null
        : dateOf(d.endYear, d.yearOnly ? "" : d.endMonth);
      const facts = [
        ...plain(e.description),
        ...e.bullets
          .filter((b) => !b.hidden && b.text.trim())
          .map((b) => b.text.trim()),
      ];
      const link = e.links.find((l) => l.url)?.url ?? null;
      if (section.kind === "experience")
        push("experience", {
          title: e.title.trim(),
          company: e.subtitle.trim(),
          location: e.location.trim() || null,
          startDate: start,
          endDate: end,
          isCurrent: d.current,
          bulletPoints: facts.slice(0, 20),
        });
      else if (section.kind === "education")
        push("education", {
          institution: e.title.trim(),
          degree: e.subtitle.trim(),
          fieldOfStudy: e.fieldOfStudy.trim(),
          startDate: start,
          endDate: end,
          gpa: e.grade.trim() || null,
          description: facts.join("\n").slice(0, 1000) || null,
        });
      else if (section.kind === "projects")
        push("projects", {
          name: e.title.trim(),
          description: facts.join("\n").slice(0, 2000),
          url: link,
          technologies: e.technologies
            .split(",")
            .map((t) => t.trim())
            .filter(Boolean)
            .slice(0, 30),
          startDate: start,
          endDate: end,
        });
    }
    if (section.kind === "skills")
      for (const group of section.groups)
        for (const item of group.items.filter(
          (i) => !i.hidden && i.text.trim(),
        ))
          push("skills", {
            name: item.text.trim(),
            category: group.label.trim() || "General",
            // The resume states no level; record that rather than guess one.
            proficiency: "Not stated",
          });
  }
  return out;
}

export const EXPORT_FORMAT = "resume-forge-master-profile";

/** Professional sections only: no contacts, IDs or account data. */
export function exportProfile(
  details: {
    fullName: string;
    location: string | null;
    professionalSummary: string | null;
  },
  entries: Record<SectionKind, SectionEntry[]>,
  now = new Date(),
): string {
  return JSON.stringify(
    {
      format: EXPORT_FORMAT,
      version: 1,
      exportedAt: now.toISOString(),
      profile: details,
      ...Object.fromEntries(
        SECTIONS.map((def) => [
          def.kind,
          entries[def.kind].map((entry) =>
            fromValues(def, toValues(def, entry)),
          ),
        ]),
      ),
    },
    null,
    2,
  );
}

/** Reads a file produced by exportProfile; each entry is still reviewed and validated. */
export function candidatesFromExport(
  json: string,
  existing: Record<SectionKind, SectionEntry[]>,
): ImportCandidate[] {
  let data: unknown;
  try {
    data = JSON.parse(json);
  } catch {
    return [];
  }
  const record =
    data && typeof data === "object" ? (data as Record<string, unknown>) : {};
  if (record.format !== EXPORT_FORMAT || record.version !== 1) return [];
  const out: ImportCandidate[] = [];
  for (const def of SECTIONS) {
    const list = record[def.kind];
    if (!Array.isArray(list)) continue;
    for (const item of list.slice(0, 100)) {
      if (!item || typeof item !== "object") continue;
      // Keep only this section's known fields, normalised through the form mapping.
      const payload = fromValues(
        def,
        toValues(def, item as Record<string, unknown>),
      );
      out.push(candidate(def, payload, existing, out.length));
    }
  }
  return out;
}

const uuid =
  /^[a-f0-9]{8}-[a-f0-9]{4}-[1-5][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i;
export interface SavedResume {
  id: string;
  title: string;
}

/** Saved resumes in this workspace, read through the resume service's own access checks. */
export function createResumeSource(
  request: SectionRequest,
  workspaceId: string,
) {
  return {
    // shortcut: first page of the library only; add cursor paging if people import from older resumes.
    list: async (signal?: AbortSignal): Promise<SavedResume[]> => {
      const data = await callJson(request, workspaceId, "/api/v1/resume", {
        signal,
      });
      if (!Array.isArray(data)) throw new SectionApiError("unavailable");
      return data.flatMap((row: unknown) => {
        const r =
          row && typeof row === "object"
            ? (row as Record<string, unknown>)
            : {};
        return typeof r.id === "string" &&
          uuid.test(r.id) &&
          typeof r.title === "string"
          ? [{ id: r.id, title: r.title.slice(0, 200) || "Untitled resume" }]
          : [];
      });
    },
    content: async (id: string, signal?: AbortSignal): Promise<unknown> => {
      if (!uuid.test(id)) throw new SectionApiError("not_found");
      const data = await callJson(
        request,
        workspaceId,
        `/api/v1/resume/${id}`,
        { signal },
      );
      return data && typeof data === "object"
        ? (data as Record<string, unknown>).content
        : null;
    },
  };
}
export type ResumeSource = ReturnType<typeof createResumeSource>;
