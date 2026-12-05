import {
  atsAssessmentSchema,
  readabilityStateSchema,
  type ReadabilityState,
  type AtsAssessment,
  jdStateSchema,
  tailoringStateSchema,
  rewriteProposalSchema,
  type RewriteTarget,
  type TailoringFact,
} from "@resume-forge/shared-types";
import {
  readinessStateSchema,
  type ReadinessState,
} from "@resume-forge/shared-types";
import { editorDocumentSchema } from "@resume-forge/shared-types";
import { summaryFromText } from "@resume-forge/shared";
import { emptySection, emptyEntry, type ResumeDraft } from "./editor-draft";

export type ApiRequest = (
  path: string,
  options?: RequestInit,
) => Promise<Response>;
export interface SavedResume {
  id: string;
  workspaceId: string;
  title: string;
  currentVersion: number;
  status: string;
  updatedAt: string;
  content: Record<string, unknown>;
}
export interface AtsAssessmentState {
  currentVersion: number;
  evaluation: null | {
    id: string;
    resumeId: string;
    versionId: string;
    resumeVersion: number;
    inputHash: string;
    jdHash: string;
    jdText?: string;
    evaluatedAt: string;
    assessment: AtsAssessment;
  };
}
export type ResumeRow = Omit<SavedResume, "content">;
/** Text read from a public job posting; the user reviews it before any job fit or tailoring run. */
export interface JobLinkResult {
  text: string;
  title?: string;
  host: string;
  truncated: boolean;
}
export class ResumeApiError extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}
const record = (value: unknown): Record<string, unknown> =>
  value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
const str = (v: unknown) => (typeof v === "string" ? v : "");
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const list = (v: unknown) => (Array.isArray(v) ? v.map(record) : []);
function row(value: unknown, workspaceId: string): ResumeRow {
  const v = record(value);
  if (
    !uuid.test(str(v.id)) ||
    v.workspaceId !== workspaceId ||
    !Number.isInteger(v.currentVersion) ||
    Number(v.currentVersion) < 1 ||
    !str(v.title) ||
    !Number.isFinite(Date.parse(str(v.updatedAt)))
  )
    throw new ResumeApiError(
      "invalid_response",
      "Resume data could not be read.",
    );
  return {
    id: str(v.id),
    workspaceId,
    title: str(v.title),
    currentVersion: Number(v.currentVersion),
    status: str(v.status),
    updatedAt: str(v.updatedAt),
  };
}
function atsState(value: unknown, id: string): AtsAssessmentState {
  const state = record(value);
  const invalid = () =>
    new ResumeApiError(
      "invalid_response",
      "Job fit result could not be read. Refresh and retry.",
    );
  if (
    Object.keys(state).some(
      (key) => !["currentVersion", "evaluation"].includes(key),
    ) ||
    !Number.isInteger(state.currentVersion) ||
    Number(state.currentVersion) < 1 ||
    !("evaluation" in state)
  )
    throw invalid();
  if (state.evaluation === null)
    return { currentVersion: Number(state.currentVersion), evaluation: null };
  const evaluation = record(state.evaluation);
  if (
    Object.keys(evaluation).some(
      (key) =>
        ![
          "id",
          "resumeId",
          "versionId",
          "resumeVersion",
          "inputHash",
          "jdHash",
          "jdText",
          "evaluatedAt",
          "assessment",
        ].includes(key),
    ) ||
    !uuid.test(str(evaluation.id)) ||
    !uuid.test(str(evaluation.versionId)) ||
    evaluation.resumeId !== id ||
    !Number.isInteger(evaluation.resumeVersion) ||
    Number(evaluation.resumeVersion) < 1 ||
    !/^[a-f0-9]{64}$/.test(str(evaluation.inputHash)) ||
    !/^[a-f0-9]{64}$/.test(str(evaluation.jdHash)) ||
    (evaluation.jdText !== undefined &&
      (typeof evaluation.jdText !== "string" ||
        evaluation.jdText.trim().length < 50 ||
        evaluation.jdText.length > 12000)) ||
    !/^\d{4}-\d{2}-\d{2}T/.test(str(evaluation.evaluatedAt)) ||
    !Number.isFinite(Date.parse(str(evaluation.evaluatedAt)))
  )
    throw invalid();
  const assessment = atsAssessmentSchema.safeParse(evaluation.assessment);
  if (!assessment.success) throw invalid();
  return {
    currentVersion: Number(state.currentVersion),
    evaluation: {
      id: str(evaluation.id),
      resumeId: id,
      versionId: str(evaluation.versionId),
      resumeVersion: Number(evaluation.resumeVersion),
      inputHash: str(evaluation.inputHash),
      jdHash: str(evaluation.jdHash),
      ...(typeof evaluation.jdText === "string"
        ? { jdText: evaluation.jdText }
        : {}),
      evaluatedAt: str(evaluation.evaluatedAt),
      assessment: assessment.data,
    },
  };
}
export function blankResume(name = ""): ResumeDraft {
  const words = name.trim().split(/\s+/).filter(Boolean);
  return {
    synthetic: false,
    title: "Untitled resume",
    header: {
      firstName: words.shift() ?? "",
      lastName: words.join(" "),
      headline: "",
      city: "",
      state: "",
      country: "",
    },
    sampleContact: { email: "", phone: "" },
    sections: ["summary", "experience", "education", "projects", "skills"].map(
      (kind, i) =>
        emptySection(
          kind as
            "summary" | "experience" | "education" | "projects" | "skills",
          `section-${String(i)}`,
        ),
    ),
  };
}
function richText(v: unknown): string {
  const node = record(v);
  return (
    str(node.text) ||
    (Array.isArray(node.content)
      ? node.content
          .map(richText)
          .join(node.type === "doc" || node.type === "bulletList" ? "\n" : "")
      : "")
  );
}
export function toResumeContent(draft: ResumeDraft): Record<string, unknown> {
  const editorDraft = editorDocumentSchema.parse(draft);
  return {
    title: draft.title,
    header: {
      ...draft.header,
      fullName: [draft.header.firstName, draft.header.lastName]
        .filter(Boolean)
        .join(" "),
      email: draft.sampleContact.email,
      phone: draft.sampleContact.phone,
      links: draft.header.links ?? [],
    },
    sampleContact: draft.sampleContact,
    sections: draft.sections.map((s) => ({
      id: s.id,
      kind: s.kind,
      label: s.label,
      hidden: s.hidden,
      summary: richText(s.summary),
      entries: s.entries.map((e) => ({
        ...e,
        description: richText(e.description),
      })),
      groups: s.groups,
    })),
    editorDraft,
  };
}
// Legacy parsed content is adapted once; the full editor document then persists
// rich text, precise dates, stable IDs, languages, visibility and appearance.
export function fromResumeContent(value: unknown): ResumeDraft {
  const v = record(value);
  if (v.editorDraft) return editorDocumentSchema.parse(v.editorDraft);
  const draft = blankResume();
  const header = record(v.header),
    contact = record(v.sampleContact);
  draft.title = str(v.title) || "Untitled resume";
  for (const k of [
    "firstName",
    "lastName",
    "headline",
    "city",
    "state",
    "country",
  ] as const)
    draft.header[k] = str(header[k]);
  draft.header.links = list(header.links)
    .filter((l) => /^https?:\/\//i.test(str(l.url)))
    .map((l) => ({
      id: str(l.id) || crypto.randomUUID(),
      label: str(l.label),
      url: str(l.url),
    }));
  draft.sampleContact = {
    email: str(contact.email) || str(header.email),
    phone: str(contact.phone) || str(header.phone),
  };
  draft.sections = list(v.sections).map((s) => {
    const kind = s.kind === "certifications" ? "projects" : s.kind;
    if (
      ![
        "summary",
        "experience",
        "education",
        "projects",
        "skills",
        "languages",
      ].includes(str(kind))
    )
      throw new ResumeApiError(
        "invalid_response",
        "This resume has an unsupported section.",
      );
    const section = emptySection(
      kind as (typeof draft.sections)[number]["kind"],
      str(s.id) || crypto.randomUUID(),
    );
    section.label = str(s.label);
    section.hidden = s.hidden === true;
    section.summary = summaryFromText(str(s.summary));
    section.entries = list(s.entries).map((e) => {
      const entry = emptyEntry(str(e.id) || crypto.randomUUID());
      for (const k of [
        "title",
        "subtitle",
        "location",
        "employmentType",
        "locationType",
        "fieldOfStudy",
        "grade",
        "technologies",
      ] as const)
        entry[k] = str(e[k]);
      entry.hidden = e.hidden === true;
      entry.description = summaryFromText(str(e.description));
      entry.bullets = list(e.bullets).map((b) => ({
        id: str(b.id) || crypto.randomUUID(),
        text: str(b.text),
        hidden: b.hidden === true,
      }));
      entry.links = list(e.links)
        .filter((l) => !str(l.url) || /^https?:\/\//i.test(str(l.url)))
        .map((l) => ({
          id: str(l.id) || crypto.randomUUID(),
          label: str(l.label),
          url: str(l.url),
        }));
      for (const [key, date] of [
        ["start", e.startDate],
        ["end", e.endDate],
      ] as const) {
        const parts = str(date).match(/^(\d{4})(?:-(\d{1,2}))?$/);
        if (parts) {
          entry.dates[key === "start" ? "startYear" : "endYear"] =
            parts[1] ?? "";
          entry.dates[key === "start" ? "startMonth" : "endMonth"] = parts[2]
            ? String(Number(parts[2]))
            : "";
        }
      }
      entry.dates.current =
        e.isCurrent === true || /present|current/i.test(str(e.endDate));
      entry.dates.yearOnly = !entry.dates.startMonth && !entry.dates.endMonth;
      return entry;
    });
    section.groups = list(s.groups).map((g) => ({
      id: str(g.id) || crypto.randomUUID(),
      label: str(g.label),
      items: list(g.items).map((i) => ({
        id: str(i.id) || crypto.randomUUID(),
        text: str(i.text),
        hidden: i.hidden === true,
      })),
    }));
    if (kind === "skills") {
      const spoken = section.groups.filter((g) =>
        /^languages$/i.test(g.label.trim()),
      );
      section.languages = spoken.flatMap((g) =>
        g.items.map((item) => ({ ...item, proficiency: "" })),
      );
      section.groups = section.groups.filter((g) => !spoken.includes(g));
    }
    if (kind === "languages") {
      section.languages = section.entries.flatMap((e) =>
        e.bullets.length
          ? e.bullets.map((b) => ({
              ...b,
              hidden: b.hidden || e.hidden,
              text: b.text.split(/\s+—\s+/, 2)[0] ?? b.text,
              proficiency: b.text.split(/\s+—\s+/, 2)[1] ?? "",
            }))
          : e.title && e.title !== section.label
            ? [{ id: e.id, text: e.title, hidden: e.hidden, proficiency: "" }]
            : [],
      );
      section.entries = [];
    }
    return section;
  });
  return editorDocumentSchema.parse(draft);
}
const exportTypes = {
  pdf: "application/pdf",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
} as const;
// A PDF starts with "%PDF-"; a DOCX is a ZIP package starting with a local file header.
const exportMagic = { pdf: "%PDF-", docx: "PK\u0003\u0004" } as const;

export function createResumeApi(request: ApiRequest, workspaceId: string) {
  async function call(
    path: string,
    method = "GET",
    body?: unknown,
    signal?: AbortSignal,
  ) {
    let response: Response;
    try {
      response = await request(path, {
        method,
        headers: {
          "X-Workspace-Id": workspaceId,
          ...(body ? { "Content-Type": "application/json" } : {}),
        },
        ...(body ? { body: JSON.stringify(body) } : {}),
        signal,
      });
    } catch {
      throw new ResumeApiError(
        "unavailable",
        "Could not reach your resumes. Keep your edits and retry.",
      );
    }
    const envelope = record(await response.json().catch(() => null));
    if (!response.ok) {
      const code = str(record(envelope.error).code);
      const message = str(record(envelope.error).message);
      throw new ResumeApiError(
        code,
        // Usage-limit messages carry the reset time, so show them as sent.
        (code === "rate_limited" || response.status === 429) &&
          message &&
          message.length <= 300
          ? message
          : path.endsWith("/job-link")
            ? code === "unauthenticated" || response.status === 401
              ? "Sign in again to read a job link."
              : message.length <= 300 && code.startsWith("job_link_")
                ? message
                : "Could not read that link. Paste the job description instead."
            : path.endsWith("/readability")
              ? code === "unauthenticated" || response.status === 401
                ? "Sign in again to check your PDF."
                : code === "revision_conflict"
                  ? "Your saved resume changed. Reopen the latest version before checking the PDF."
                  : code === "not_found"
                    ? "This resume is no longer available."
                    : "Could not check this PDF. Your resume is unchanged. Save and retry; very large or unsupported PDFs may need a simpler export."
              : path.endsWith("/ats-assessment")
                ? code === "unauthenticated" || response.status === 401
                  ? "Sign in again to check job fit."
                  : code === "revision_conflict"
                    ? "Your saved resume changed. Reopen the latest version before checking job fit."
                    : code === "invalid_input"
                      ? "Use a job description between 50 and 12,000 characters and save your resume first."
                      : "Job fit is unavailable. Your resume is unchanged. Retry later."
                : /\/(jd-match|ai-rewrite|tailoring)(?:\/|$)/.test(path) &&
                    str(record(envelope.error).message).length <= 700
                  ? str(record(envelope.error).message) ||
                    "ATS request failed. Retry."
                  : code === "revision_conflict"
                    ? "A newer version exists. Your edits are kept; reopen the saved resume before saving again."
                    : code === "invalid_input" ||
                        code === "unsupported_media_type"
                      ? path.endsWith("/parse")
                        ? "Could not read this file. Use a text-based PDF, DOCX, TXT or Markdown file."
                        : "Could not save this document. Check field lengths, links and dates; your edits are kept."
                      : code === "file_too_large"
                        ? path.endsWith("/parse")
                          ? "File exceeds the upload limit."
                          : "Document exceeds the save limit. Shorten its content; your edits are kept."
                        : code === "not_found"
                          ? "This resume is no longer available."
                          : code === "resume_unavailable" &&
                              path.endsWith("/parse") &&
                              message &&
                              message.length <= 300
                            ? message
                            : "Could not load or save your resume. Retry when the service is available.",
      );
    }
    return envelope.data;
  }
  function detail(v: unknown): SavedResume {
    const data = record(v);
    const content = record(data.content);
    fromResumeContent(content);
    return { ...row(data, workspaceId), content };
  }
  function savedTarget(id: string, version: number) {
    if (
      !uuid.test(id) ||
      !Number.isSafeInteger(version) ||
      version < 1 ||
      version > 999999999
    )
      throw new ResumeApiError(
        "invalid_input",
        "Choose a saved resume version.",
      );
  }
  function tailoringState(value: unknown) {
    const parsed = tailoringStateSchema.safeParse(value);
    if (!parsed.success)
      throw new ResumeApiError(
        "invalid_response",
        "Could not read tailoring results. Refresh this page and reopen your saved resume.",
      );
    return parsed.data;
  }
  return {
    tailoring: async (id: string, signal?: AbortSignal) => {
      savedTarget(id, 1);
      return tailoringState(
        await call(`/api/v1/resume/${id}/tailoring`, "GET", undefined, signal),
      );
    },
    startTailoring: async (
      id: string,
      expectedVersion: number,
      requestId: string,
      jdText: string,
      additionalFacts: TailoringFact[] = [],
    ) => {
      savedTarget(id, expectedVersion);
      const data = tailoringState(
        await call(`/api/v1/resume/${id}/tailoring`, "POST", {
          id: requestId,
          expectedVersion,
          jdText,
          consent: true,
          additionalFacts,
        }),
      );
      if (
        data.currentVersion !== expectedVersion ||
        data.run?.id !== requestId ||
        data.run.sourceVersion !== expectedVersion
      )
        throw new ResumeApiError(
          "invalid_response",
          "Tailoring returned a different request or version.",
        );
      return data;
    },
    cancelTailoring: async (id: string, runId: string) =>
      tailoringState(
        await call(`/api/v1/resume/${id}/tailoring/cancel`, "POST", { runId }),
      ),
    applyTailoring: async (
      id: string,
      expectedVersion: number,
      runId: string,
      selectedIds: string[],
      title: string,
    ) => {
      savedTarget(id, expectedVersion);
      const copy = detail(
        await call(`/api/v1/resume/${id}/tailoring/apply`, "POST", {
          expectedVersion,
          runId,
          selectedIds,
          title,
        }),
      );
      if (copy.id === id)
        throw new ResumeApiError(
          "invalid_response",
          "Tailoring must create a separate resume.",
        );
      return copy;
    },
    list: async (signal?: AbortSignal, cursor?: string) => {
      const data = await call(
        cursor ? `/api/v1/resume?cursor=${cursor}` : "/api/v1/resume",
        "GET",
        undefined,
        signal,
      );
      if (!Array.isArray(data))
        throw new ResumeApiError(
          "invalid_response",
          "Resume list could not be read.",
        );
      return data.map((v) => row(v, workspaceId));
    },
    load: async (id: string, signal?: AbortSignal) => {
      if (!uuid.test(id))
        throw new ResumeApiError(
          "not_found",
          "Open a saved resume from your library.",
        );
      return detail(
        await call(`/api/v1/resume/${id}`, "GET", undefined, signal),
      );
    },
    create: async (id: string, draft: ResumeDraft, sourceText?: string) =>
      detail(
        await call("/api/v1/resume", "POST", {
          id,
          content: {
            ...toResumeContent(draft),
            ...(sourceText ? { rawText: sourceText } : {}),
          },
        }),
      ),
    save: async (
      id: string,
      expectedVersion: number,
      draft: ResumeDraft,
      sourceText?: string,
    ) =>
      detail(
        await call(`/api/v1/resume/${id}`, "PUT", {
          expectedVersion,
          content: {
            ...toResumeContent(draft),
            ...(sourceText ? { rawText: sourceText } : {}),
          },
        }),
      ),
    readability: async (
      id: string,
      signal?: AbortSignal,
    ): Promise<ReadabilityState> => {
      if (!uuid.test(id))
        throw new ResumeApiError("invalid_input", "Open a saved resume first.");
      const result = readabilityStateSchema.safeParse(
        await call(
          `/api/v1/resume/${id}/readability`,
          "GET",
          undefined,
          signal,
        ),
      );
      if (
        !result.success ||
        (result.data.evaluation &&
          (result.data.evaluation.resumeId !== id ||
            result.data.evaluation.resumeVersion !==
              result.data.currentVersion))
      )
        throw new ResumeApiError(
          "invalid_response",
          "The PDF check could not be read. Refresh and retry.",
        );
      return result.data;
    },
    runReadability: async (
      id: string,
      expectedVersion: number,
      signal?: AbortSignal,
    ): Promise<ReadabilityState> => {
      savedTarget(id, expectedVersion);
      const result = readabilityStateSchema.safeParse(
        await call(
          `/api/v1/resume/${id}/readability`,
          "POST",
          { expectedVersion },
          signal,
        ),
      );
      if (
        !result.success ||
        !result.data.evaluation ||
        result.data.currentVersion !== expectedVersion ||
        result.data.evaluation.resumeVersion !== expectedVersion ||
        result.data.evaluation.resumeId !== id
      )
        throw new ResumeApiError(
          "invalid_response",
          "The PDF check could not be read. Refresh and retry.",
        );
      return result.data;
    },
    atsAssessment: async (
      id: string,
      signal?: AbortSignal,
    ): Promise<AtsAssessmentState> => {
      if (!uuid.test(id))
        throw new ResumeApiError("invalid_input", "Open a saved resume first.");
      return atsState(
        await call(
          `/api/v1/resume/${id}/ats-assessment`,
          "GET",
          undefined,
          signal,
        ),
        id,
      );
    },
    runAtsAssessment: async (
      id: string,
      expectedVersion: number,
      jdText: string,
    ): Promise<AtsAssessmentState> => {
      savedTarget(id, expectedVersion);
      const text = jdText.trim();
      if (text.length < 50 || text.length > 12000)
        throw new ResumeApiError(
          "invalid_input",
          "Use a job description between 50 and 12,000 characters.",
        );
      const data = atsState(
        await call(`/api/v1/resume/${id}/ats-assessment`, "POST", {
          expectedVersion,
          jdText: text,
          consent: true,
        }),
        id,
      );
      if (
        data.currentVersion !== expectedVersion ||
        data.evaluation?.resumeVersion !== expectedVersion
      )
        throw new ResumeApiError(
          "invalid_response",
          "Job fit does not match this saved resume version. Reopen and retry.",
        );
      return data;
    },
    readiness: async (
      id: string,
      signal?: AbortSignal,
    ): Promise<ReadinessState> => {
      if (!uuid.test(id))
        throw new ResumeApiError("invalid_input", "Open a saved resume first.");
      const result = readinessStateSchema.safeParse(
        await call(`/api/v1/resume/${id}/readiness`, "GET", undefined, signal),
      );
      if (
        !result.success ||
        [result.data.evaluation, result.data.previous].some(
          (e) => e && e.resumeId !== id,
        )
      )
        throw new ResumeApiError(
          "invalid_response",
          "Readiness result could not be read.",
        );
      return result.data;
    },
    runReadiness: async (
      id: string,
      expectedVersion: number,
    ): Promise<ReadinessState> => {
      savedTarget(id, expectedVersion);
      const result = readinessStateSchema.safeParse(
        await call(`/api/v1/resume/${id}/readiness`, "POST", {
          expectedVersion,
        }),
      );
      if (
        !result.success ||
        result.data.evaluation?.resumeId !== id ||
        result.data.evaluation.resumeVersion !== expectedVersion ||
        result.data.currentVersion !== expectedVersion
      )
        throw new ResumeApiError(
          "invalid_response",
          "Readiness result did not match this saved version.",
        );
      return result.data;
    },
    setReadinessDismissed: async (
      id: string,
      expectedVersion: number,
      evaluationId: string,
      issueId: string,
      dismissed: boolean,
    ): Promise<ReadinessState> => {
      savedTarget(id, expectedVersion);
      const result = readinessStateSchema.safeParse(
        await call(`/api/v1/resume/${id}/readiness/preferences`, "PUT", {
          expectedVersion,
          evaluationId,
          issueId,
          dismissed,
        }),
      );
      if (
        !result.success ||
        result.data.evaluation?.resumeId !== id ||
        result.data.evaluation.id !== evaluationId ||
        result.data.currentVersion !== expectedVersion
      )
        throw new ResumeApiError(
          "invalid_response",
          "Feedback did not match this saved assessment.",
        );
      return result.data;
    },
    jdMatch: async (id: string, signal?: AbortSignal) => {
      if (!uuid.test(id))
        throw new ResumeApiError("invalid_input", "Open a saved resume.");
      const data = jdStateSchema.parse(
        await call(`/api/v1/resume/${id}/jd-match`, "GET", undefined, signal),
      );
      if (data.evaluation && data.evaluation.resumeId !== id)
        throw new ResumeApiError(
          "invalid_response",
          "Wrong assessment identity.",
        );
      return data;
    },
    runJdMatch: async (
      id: string,
      expectedVersion: number,
      jdText: string,
      semantic: boolean,
      consent: boolean,
    ) => {
      savedTarget(id, expectedVersion);
      const data = jdStateSchema.parse(
        await call(`/api/v1/resume/${id}/jd-match`, "POST", {
          expectedVersion,
          jdText,
          semantic,
          consent,
        }),
      );
      if (
        data.currentVersion !== expectedVersion ||
        data.evaluation?.resumeVersion !== expectedVersion ||
        data.evaluation.resumeId !== id ||
        data.evaluation.jdText !== jdText.trim()
      )
        throw new ResumeApiError(
          "invalid_response",
          "Assessment does not match this saved resume and JD.",
        );
      return data;
    },
    dismissJd: async (
      id: string,
      expectedVersion: number,
      evaluationId: string,
      issueId: string,
      dismissed: boolean,
    ) => {
      savedTarget(id, expectedVersion);
      const data = jdStateSchema.parse(
        await call(`/api/v1/resume/${id}/jd-match/preferences`, "PUT", {
          expectedVersion,
          evaluationId,
          issueId,
          dismissed,
        }),
      );
      if (
        data.currentVersion !== expectedVersion ||
        data.evaluation?.id !== evaluationId ||
        data.evaluation.resumeId !== id
      )
        throw new ResumeApiError(
          "invalid_response",
          "Feedback does not match this assessment.",
        );
      return data;
    },
    requestRewrite: async (
      id: string,
      expectedVersion: number,
      target: RewriteTarget,
      consent = true,
    ) => {
      savedTarget(id, expectedVersion);
      const data = rewriteProposalSchema.parse(
        await call(`/api/v1/resume/${id}/ai-rewrite`, "POST", {
          expectedVersion,
          target,
          consent,
        }),
      );
      if (
        data.resumeId !== id ||
        data.resumeVersion !== expectedVersion ||
        JSON.stringify(data.target) !== JSON.stringify(target)
      )
        throw new ResumeApiError(
          "invalid_response",
          "Suggestion does not match this saved entry.",
        );
      return data;
    },
    applyRewrite: async (
      id: string,
      expectedVersion: number,
      proposalId: string,
    ) => {
      savedTarget(id, expectedVersion);
      const value = record(
        await call(`/api/v1/resume/${id}/ai-rewrite/apply`, "POST", {
          expectedVersion,
          proposalId,
        }),
      );
      if (value.currentVersion !== expectedVersion + 1)
        throw new ResumeApiError(
          "invalid_response",
          "Suggestion apply returned a different version.",
        );
      return {
        currentVersion: value.currentVersion,
        content: record(value.content),
        draft: fromResumeContent(value.content),
      };
    },
    remove: async (id: string, version: number) => {
      savedTarget(id, version);
      const result = record(
        await call(`/api/v1/resume/${id}`, "DELETE", {
          expectedVersion: version,
        }),
      );
      if (result.deleted !== true || result.id !== id)
        throw new ResumeApiError(
          "invalid_response",
          "Deletion could not be confirmed. Refresh your library.",
        );
    },
    restore: async (id: string, version: number) => {
      savedTarget(id, version);
      return detail(
        await call(`/api/v1/resume/${id}/restore`, "POST", {
          expectedVersion: version,
        }),
      );
    },
    download: async (
      id: string,
      version: number,
      format: "pdf" | "docx" = "pdf",
    ) => {
      savedTarget(id, version);
      const name = format.toUpperCase();
      let response: Response;
      try {
        response = await request(
          `/api/v1/resume/${id}/${format}?version=${String(version)}`,
          { headers: { "X-Workspace-Id": workspaceId } },
        );
      } catch {
        throw new ResumeApiError(
          "unavailable",
          `Could not download ${name}. Retry when the service is available.`,
        );
      }
      if (!response.ok) {
        const error = record(
          record(await response.json().catch(() => null)).error,
        );
        const code = str(error.code);
        throw new ResumeApiError(
          code,
          code === "revision_conflict"
            ? "A newer saved version exists. Refresh your library or reopen this resume before downloading."
            : code === "not_found"
              ? "This resume is no longer available."
              : code === "invalid_input"
                ? `${name} could not render this saved resume. Check its characters, then save again.`
                : `Could not prepare ${name}. Your saved resume is unchanged; retry.`,
        );
      }
      if (
        response.headers.get("Content-Type")?.split(";")[0] !==
          exportTypes[format] ||
        response.headers.get("X-Resume-Version") !== String(version)
      )
        throw new ResumeApiError(
          "invalid_response",
          "The downloaded file did not match this saved version.",
        );
      const blob = await response.blob();
      if (
        !blob.size ||
        blob.size > 15 * 1024 * 1024 ||
        (await blob.slice(0, exportMagic[format].length).text()) !==
          exportMagic[format]
      )
        throw new ResumeApiError(
          "invalid_response",
          `The downloaded ${name} could not be read. Retry.`,
        );
      return blob;
    },
    fetchJobLink: async (url: string): Promise<JobLinkResult> => {
      const data = record(
        await call("/api/v1/resume/job-link", "POST", { url: url.trim() }),
      );
      const text = str(data.text);
      if (!text.trim() || text.length > 12_000)
        throw new ResumeApiError(
          "invalid_response",
          "Could not read that link. Paste the job description instead.",
        );
      return {
        text,
        ...(str(data.title) ? { title: str(data.title).slice(0, 300) } : {}),
        host: str(data.host),
        truncated: data.truncated === true,
      };
    },
    parse: async (file: File) => {
      const extensions: Record<string, string> = {
        pdf: "application/pdf",
        docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        txt: "text/plain",
        md: "text/markdown",
      };
      const mimeType =
        extensions[file.name.split(".").at(-1)?.toLowerCase() ?? ""];
      if (!mimeType)
        throw new ResumeApiError(
          "unsupported_media_type",
          "Choose a PDF, DOCX, TXT or Markdown file.",
        );
      if (!file.size || file.size > 10 * 1024 * 1024)
        throw new ResumeApiError(
          "file_too_large",
          "Choose a non-empty file up to 10 MB.",
        );
      const bytes = new Uint8Array(await file.arrayBuffer());
      let binary = "";
      for (let i = 0; i < bytes.length; i += 8192)
        binary += String.fromCharCode(...bytes.subarray(i, i + 8192));
      const data = record(
        await call("/api/v1/resume/parse", "POST", {
          fileName: file.name,
          mimeType,
          fileBase64: btoa(binary),
        }),
      );
      return { draft: fromResumeContent(data), text: str(data.rawText) };
    },
  };
}
