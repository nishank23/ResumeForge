import { createReadabilityUseCases } from "./readability.js";
import { createAssessmentUseCases, type AtsClient } from "./ats/assessment.js";
import { createAtsUseCases } from "./ats/use-cases.js";
import { createTailoringUseCases } from "./tailoring/use-cases.js";
import type { AiProviders } from "./ats/ai.js";
import { computeReadiness } from "@resume-forge/resume-core";
import { readinessProjection } from "./readiness-projection.js";
import { READINESS_RUBRIC } from "@resume-forge/resume-core";
import { readinessHints } from "@resume-forge/shared-types";
import {
  readinessEvaluationSchema,
  readinessRequestSchema,
  readinessPreferenceSchema,
  type ReadinessEvaluation,
  type ReadinessState,
} from "@resume-forge/shared-types";
import { editorDocumentSchema } from "@resume-forge/shared-types";
import { renderSavedResumeDocx, renderSavedResumePdf } from "./pdf.js";
import { createHash, randomUUID } from "node:crypto";
import { z } from "zod";
import { authorizePersonalScope } from "@resume-forge/access-policy";
import {
  resolvedActorSchema,
  type ResolvedActor,
} from "@resume-forge/access-policy/server";
import { type AuditEventIntent } from "@resume-forge/audit-contracts";
import {
  withPersonalAuditTransaction,
  type createDatabaseClient,
} from "@resume-forge/prisma-client";
import {
  ResumeError,
  resumeCreateRequestSchema,
  resumeUpdateRequestSchema,
  type ResumeUpdateRequest,
  type ParsedResumeContentDto,
  type ResumeDetailDto,
  type ResumeSummaryDto,
} from "./contracts.js";

type Database = ReturnType<typeof createDatabaseClient>;

class ResumeCreationReplay extends Error {}

type JsonObject = { [Key in string]?: JsonValue | null };
type JsonArray = (JsonValue | null)[];
type JsonValue = string | number | boolean | JsonObject | JsonArray;

export interface ResumeServiceContext {
  actor: ResolvedActor;
  selectedWorkspaceId?: string;
  correlationId: string;
}

export function createResumeUseCases(
  db: Database,
  now = Date.now,
  renderPdf = renderSavedResumePdf,
  providers?: AiProviders,
  atsClient?: AtsClient,
  renderDocx = renderSavedResumeDocx,
) {
  function assertContext(context: ResumeServiceContext) {
    if (
      !resolvedActorSchema.safeParse(context.actor).success ||
      context.actor.expiresAt <= now()
    ) {
      throw new ResumeError("unauthenticated");
    }
    if (!z.string().uuid().safeParse(context.correlationId).success) {
      throw new ResumeError("invalid_input", "Invalid correlation ID");
    }
  }

  function createAuditIntent(
    context: ResumeServiceContext,
    action: AuditEventIntent["action"],
    resourceId: string,
    metadata: AuditEventIntent["metadata"] = {},
  ): AuditEventIntent {
    return {
      eventId: randomUUID(),
      action,
      actorUserId: context.actor.userId,
      targetUserId: context.actor.userId,
      workspaceType: "individual",
      workspaceId: context.actor.personalWorkspaceId,
      resourceType: "resume",
      resourceId,
      outcome: "succeeded",
      occurredAt: new Date(now()).toISOString(),
      correlationId: context.correlationId,
      metadata,
    };
  }

  async function authorizeWorkspace(
    context: ResumeServiceContext,
    _permission:
      | "resume.create"
      | "resume.read"
      | "resume.update"
      | "resume.delete"
      | "resume.download"
      | "skillgap.analyze"
      | "ats.run"
      | "ats.view"
      | "resume.generate",
  ) {
    assertContext(context);
    const workspace = await db.workspace.findFirst({
      where: {
        id: context.actor.personalWorkspaceId,
        type: "individual",
        personalOwnerUserId: context.actor.userId,
      },
      select: { id: true, type: true, personalOwnerUserId: true },
    });

    if (!workspace || !workspace.personalOwnerUserId) {
      throw new ResumeError("forbidden", "Workspace not found or unauthorized");
    }

    const decision = authorizePersonalScope({
      actorUserId: context.actor.userId,
      workspace: {
        id: workspace.id,
        type: workspace.type,
        personalOwnerUserId: workspace.personalOwnerUserId,
      },
      clientSelectedWorkspaceId: context.selectedWorkspaceId,
    });

    if (!decision.allowed) {
      throw new ResumeError("forbidden", decision.code);
    }

    return workspace;
  }

  async function createResume(
    context: ResumeServiceContext,
    input: unknown,
  ): Promise<ResumeDetailDto> {
    const parsed = resumeCreateRequestSchema.safeParse(input);
    if (!parsed.success)
      throw new ResumeError("invalid_input", "Invalid editor document");
    const workspace = await authorizeWorkspace(context, "resume.create");
    const { id, content } = parsed.data;
    const versionId = randomUUID();
    try {
      await withPersonalAuditTransaction(
        db,
        context.actor.userId,
        createAuditIntent(context, "resume.created", id, {
          versionId,
          status: "draft",
        }),
        async (tx) => {
          await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${context.actor.userId}))`;
          const existing = await tx.resume.findUnique({ where: { id } });
          if (existing) {
            if (
              existing.ownerUserId !== context.actor.userId ||
              existing.workspaceId !== workspace.id
            )
              throw new ResumeError(
                "revision_conflict",
                "Creation ID already used",
              );
            // A repeated creation request retrieves the original; never re-applies content.
            throw new ResumeCreationReplay();
          }
          // Current schema requires this FK. Keep this anchor empty; uploaded facts
          // never overwrite a master professional profile or UserContact.
          let profile = await tx.userProfile.findUnique({
            where: { userId: context.actor.userId },
            select: { id: true },
          });
          if (!profile) {
            const profileId = randomUUID();
            await tx.$executeRaw`INSERT INTO "UserProfile" ("id", "userId", "fullName", "createdAt", "updatedAt") VALUES (${profileId}::uuid, ${context.actor.userId}::uuid, '', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)`;
            profile = { id: profileId };
          }
          const json = JSON.parse(JSON.stringify(content)) as JsonObject;
          await tx.resume.create({
            data: {
              id,
              profileId: profile.id,
              ownerUserId: context.actor.userId,
              workspaceType: "individual",
              workspaceId: workspace.id,
              createdByUserId: context.actor.userId,
              templateId: "default",
              content: json,
              status: "draft",
            },
          });
          await tx.resumeVersion.create({
            data: {
              id: versionId,
              resumeId: id,
              versionNumber: 1,
              content: json,
              createdByUserId: context.actor.userId,
            },
          });
        },
      );
    } catch (error) {
      // A replay rolls back before audit capture, then returns the owned original.
      if (!(error instanceof ResumeCreationReplay)) throw error;
    }
    return getResumeById(context, id);
  }

  /**
   * Fetches an owned resume and its current version content.
   */
  async function getResumeById(
    context: ResumeServiceContext,
    resumeId: string,
  ): Promise<ResumeDetailDto> {
    if (!z.string().uuid().safeParse(resumeId).success) {
      throw new ResumeError("invalid_input", "Invalid resume ID");
    }

    await authorizeWorkspace(context, "resume.read");

    const resume = await db.resume.findFirst({
      where: {
        status: { not: "deleted" },
        id: resumeId,
        ownerUserId: context.actor.userId,
        workspaceId: context.actor.personalWorkspaceId,
      },
      include: {
        versions: {
          where: { versionNumber: 1 },
          take: 1,
        },
      },
    });

    if (!resume) {
      throw new ResumeError("not_found", "Resume not found");
    }

    const rawContent = resume.content ?? resume.versions[0]?.content;
    const content = (rawContent ?? {}) as unknown as ParsedResumeContentDto;

    return {
      id: resume.id,
      profileId: resume.profileId,
      workspaceId: resume.workspaceId,
      title: content.title || "Untitled Resume",
      templateId: resume.templateId,
      currentVersion: resume.currentVersion,
      status: resume.status,
      atsScore: resume.atsScore,
      content,
      createdAt: resume.createdAt.toISOString(),
      updatedAt: resume.updatedAt.toISOString(),
    };
  }

  /**
   * Lists all resumes owned by the authenticated actor in the workspace.
   */
  async function listResumes(
    context: ResumeServiceContext,
    cursor?: string,
  ): Promise<ResumeSummaryDto[]> {
    await authorizeWorkspace(context, "resume.read");
    if (cursor && !z.string().uuid().safeParse(cursor).success)
      throw new ResumeError("invalid_input");
    const boundary = cursor
      ? await db.resume.findFirst({
          where: {
            status: { not: "deleted" },
            id: cursor,
            ownerUserId: context.actor.userId,
            workspaceId: context.actor.personalWorkspaceId,
          },
          select: { id: true, updatedAt: true },
        })
      : null;
    if (cursor && !boundary) throw new ResumeError("not_found");
    const resumes = await db.resume.findMany({
      where: {
        status: { not: "deleted" },
        ownerUserId: context.actor.userId,
        workspaceId: context.actor.personalWorkspaceId,
      },
      ...(boundary ? { cursor: { id: boundary.id }, skip: 1 } : {}),
      // The list never shows AI history, which can hold up to 2 MB per resume.
      omit: { atsBreakdown: true },
      take: 50,
      orderBy: [{ updatedAt: "desc" }, { id: "desc" }],
    });

    return resumes.map((r) => {
      const content = r.content as unknown as ParsedResumeContentDto | null;
      return {
        id: r.id,
        profileId: r.profileId,
        workspaceId: r.workspaceId,
        title: content?.title || "Untitled Resume",
        templateId: r.templateId,
        currentVersion: r.currentVersion,
        status: r.status,
        atsScore: r.atsScore,
        createdAt: r.createdAt.toISOString(),
        updatedAt: r.updatedAt.toISOString(),
      };
    });
  }

  /**
   * Updates an existing resume, creates a new version, and advances currentVersion.
   * Ensures strict ID isolation (editing resume 1 ONLY updates resume 1).
   */
  async function updateResume(
    context: ResumeServiceContext,
    resumeId: string,
    input: ResumeUpdateRequest,
  ): Promise<ResumeDetailDto> {
    if (!z.string().uuid().safeParse(resumeId).success) {
      throw new ResumeError("invalid_input", "Invalid resume ID");
    }
    const parsedInput = resumeUpdateRequestSchema.safeParse(input);
    if (!parsedInput.success) {
      throw new ResumeError(
        "invalid_input",
        parsedInput.error.errors.map((e) => e.message).join(", "),
      );
    }
    const data = parsedInput.data;
    const contentToSave = {
      ...data.content,
      ...(data.title ? { title: data.title } : {}),
      ...(data.content.editorDraft && data.title
        ? { editorDraft: { ...data.content.editorDraft, title: data.title } }
        : {}),
    };
    await authorizeWorkspace(context, "resume.update");

    const versionId = randomUUID();
    const auditIntent = createAuditIntent(context, "resume.updated", resumeId, {
      versionId,
      status: data.status ?? "draft",
    });

    const updated = await withPersonalAuditTransaction(
      db,
      context.actor.userId,
      auditIntent,
      async (tx) => {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${resumeId}))`;
        const existing = await tx.resume.findFirst({
          where: {
            status: { not: "deleted" },
            id: resumeId,
            ownerUserId: context.actor.userId,
            workspaceId: context.actor.personalWorkspaceId,
          },
          select: { id: true, currentVersion: true },
        });

        if (!existing) {
          throw new ResumeError("not_found", "Resume not found");
        }

        if (existing.currentVersion !== data.expectedVersion) {
          throw new ResumeError("revision_conflict", "Resume version conflict");
        }

        const newVersionNumber = existing.currentVersion + 1;

        await tx.resumeVersion.create({
          data: {
            id: versionId,
            resumeId,
            versionNumber: newVersionNumber,
            content: JSON.parse(JSON.stringify(contentToSave)) as JsonObject,
            createdByUserId: context.actor.userId,
          },
        });

        const resumeRecord = await tx.resume.update({
          where: { id: resumeId, currentVersion: data.expectedVersion },
          data: {
            currentVersion: newVersionNumber,
            atsScore: null,
            pdfR2Key: null,
            content: JSON.parse(JSON.stringify(contentToSave)) as JsonObject,
            ...(data.templateId !== undefined
              ? { templateId: data.templateId }
              : {}),
            ...(data.status ? { status: data.status } : {}),
          },
        });

        return resumeRecord;
      },
    );

    return {
      id: updated.id,
      profileId: updated.profileId,
      workspaceId: updated.workspaceId,
      title: data.title ?? data.content.title,
      templateId: updated.templateId,
      currentVersion: updated.currentVersion,
      status: updated.status,
      atsScore: updated.atsScore,
      content: contentToSave,
      createdAt: updated.createdAt.toISOString(),
      updatedAt: updated.updatedAt.toISOString(),
    };
  }

  /**
   * Deletes a resume and all its version history.
   */
  async function deleteResume(
    context: ResumeServiceContext,
    resumeId: string,
  ): Promise<{ deleted: true; id: string }> {
    if (!z.string().uuid().safeParse(resumeId).success) {
      throw new ResumeError("invalid_input", "Invalid resume ID");
    }
    await authorizeWorkspace(context, "resume.delete");

    const auditIntent = createAuditIntent(
      context,
      "resume.deleted",
      resumeId,
      {},
    );

    await withPersonalAuditTransaction(
      db,
      context.actor.userId,
      auditIntent,
      async (tx) => {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${resumeId}))`;
        const existing = await tx.resume.findFirst({
          where: {
            status: { not: "deleted" },
            id: resumeId,
            ownerUserId: context.actor.userId,
            workspaceId: context.actor.personalWorkspaceId,
          },
          select: { id: true },
        });

        if (!existing) {
          throw new ResumeError("not_found", "Resume not found");
        }

        await tx.resumeVersion.deleteMany({ where: { resumeId } });
        await tx.taskRun.deleteMany({ where: { resumeId } });
        await tx.resume.delete({ where: { id: resumeId } });
        return null;
      },
    );

    return { deleted: true, id: resumeId };
  }

  /** Reversible personal deletion uses existing UPDATE grants; history is immutable. */
  async function removeResume(
    context: ResumeServiceContext,
    resumeId: string,
    input: unknown,
  ) {
    if (!z.string().uuid().safeParse(resumeId).success)
      throw new ResumeError("invalid_input");
    const parsed = z
      .object({ expectedVersion: z.number().int().positive() })
      .strict()
      .safeParse(input);
    if (!parsed.success) throw new ResumeError("invalid_input");
    await authorizeWorkspace(context, "resume.delete");
    await withPersonalAuditTransaction(
      db,
      context.actor.userId,
      createAuditIntent(context, "resume.deleted", resumeId, {
        status: "deleted",
      }),
      async (tx) => {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${resumeId}))`;
        const existing = await tx.resume.findFirst({
          where: {
            id: resumeId,
            ownerUserId: context.actor.userId,
            workspaceId: context.actor.personalWorkspaceId,
          },
        });
        if (!existing) throw new ResumeError("not_found");
        if (existing.currentVersion !== parsed.data.expectedVersion)
          throw new ResumeError("revision_conflict");
        await tx.$executeRaw`SELECT set_config('resume_forge.actor',${context.actor.userId},true),set_config('resume_forge.workspace',${context.actor.personalWorkspaceId},true)`;
        await tx.$executeRaw`DELETE FROM "ResumeSearchChunk" WHERE "resumeId"=${resumeId}::uuid AND "ownerUserId"=${context.actor.userId}::uuid AND "workspaceId"=${context.actor.personalWorkspaceId}::uuid`;
        await tx.resume.update({
          where: { id: resumeId },
          data: { status: "deleted", pdfR2Key: null },
        });
      },
    );
    return { deleted: true as const, id: resumeId };
  }
  async function restoreResume(
    context: ResumeServiceContext,
    resumeId: string,
    input: unknown,
  ) {
    if (!z.string().uuid().safeParse(resumeId).success)
      throw new ResumeError("invalid_input");
    const parsed = z
      .object({ expectedVersion: z.number().int().positive() })
      .strict()
      .safeParse(input);
    if (!parsed.success) throw new ResumeError("invalid_input");
    await authorizeWorkspace(context, "resume.update");
    await withPersonalAuditTransaction(
      db,
      context.actor.userId,
      createAuditIntent(context, "resume.updated", resumeId, {
        status: "restored",
      }),
      async (tx) => {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${resumeId}))`;
        const existing = await tx.resume.findFirst({
          where: {
            id: resumeId,
            ownerUserId: context.actor.userId,
            workspaceId: context.actor.personalWorkspaceId,
          },
        });
        if (!existing) throw new ResumeError("not_found");
        if (existing.currentVersion !== parsed.data.expectedVersion)
          throw new ResumeError("revision_conflict");
        if (existing.status === "deleted")
          await tx.resume.update({
            where: { id: resumeId },
            data: { status: "draft" },
          });
      },
    );
    return getResumeById(context, resumeId);
  }
  /** Renders the exact current saved version; PDF and DOCX share one authorization/audit path. */
  async function downloadExport(
    context: ResumeServiceContext,
    resumeId: string,
    version: number,
    format: "pdf" | "docx",
  ) {
    if (
      !z.string().uuid().safeParse(resumeId).success ||
      !Number.isSafeInteger(version) ||
      version < 1
    )
      throw new ResumeError("invalid_input");
    await authorizeWorkspace(context, "resume.download");
    const where = {
      id: resumeId,
      ownerUserId: context.actor.userId,
      workspaceId: context.actor.personalWorkspaceId,
      status: { not: "deleted" },
    };
    const resume = await db.resume.findFirst({
      where,
      select: { id: true, currentVersion: true },
    });
    if (!resume) throw new ResumeError("not_found");
    if (resume.currentVersion !== version)
      throw new ResumeError("revision_conflict");
    const snapshot = await db.resumeVersion.findUnique({
      where: { resumeId_versionNumber: { resumeId, versionNumber: version } },
    });
    if (!snapshot) throw new ResumeError("not_found");
    const content = snapshot.content as Record<string, unknown>;
    const document = editorDocumentSchema.safeParse(content.editorDraft);
    if (!document.success)
      throw new ResumeError(
        "invalid_input",
        "Reopen and save this resume before downloading.",
      );
    const bytes = await (format === "pdf" ? renderPdf : renderDocx)(
      document.data,
    );
    // Rendering happens outside the transaction. Deletion, edits or expiry during
    // rendering must deny retrieval, without publishing a stale private artifact.
    await authorizeWorkspace(context, "resume.download");
    await withPersonalAuditTransaction(
      db,
      context.actor.userId,
      createAuditIntent(context, "resume.downloaded", resumeId, {
        versionId: snapshot.id,
        status: "succeeded",
      }),
      async (tx) => {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${resumeId}))`;
        const current = await tx.resume.findFirst({
          where,
          select: { currentVersion: true },
        });
        if (!current) throw new ResumeError("not_found");
        if (current.currentVersion !== version)
          throw new ResumeError("revision_conflict");
      },
    );
    const title =
      document.data.title.replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 100) ||
      "Resume";
    return {
      bytes,
      fileName: `${title}-v${String(version)}.${format}`,
      version,
    };
  }
  const downloadPdf = (
    context: ResumeServiceContext,
    resumeId: string,
    version: number,
  ) => downloadExport(context, resumeId, version, "pdf");
  const downloadDocx = (
    context: ResumeServiceContext,
    resumeId: string,
    version: number,
  ) => downloadExport(context, resumeId, version, "docx");

  const readinessHistorySchema = z
    .object({
      evaluations: z.array(readinessEvaluationSchema).max(100),
      dismissed: z.array(z.string().max(400)).max(100),
    })
    .strict();
  function readinessHistory(value: unknown) {
    if (value === null || value === undefined)
      return { evaluations: [], dismissed: [] };
    const root = z.record(z.unknown()).safeParse(value);
    if (!root.success)
      throw new ResumeError(
        "resume_unavailable",
        "Assessment metadata could not be read.",
      );
    if (!root.data.readiness) return { evaluations: [], dismissed: [] };
    const result = readinessHistorySchema.safeParse(root.data.readiness);
    if (!result.success)
      throw new ResumeError(
        "resume_unavailable",
        "Assessment metadata could not be read.",
      );
    return result.data;
  }
  const readinessWhere = (context: ResumeServiceContext, id: string) => ({
    id,
    ownerUserId: context.actor.userId,
    workspaceId: context.actor.personalWorkspaceId,
    status: { not: "deleted" },
  });
  function readinessState(
    version: number,
    history: { evaluations: ReadinessEvaluation[]; dismissed: string[] },
  ): ReadinessState {
    return {
      currentVersion: version,
      evaluation: history.evaluations.at(-1) ?? null,
      previous: history.evaluations.at(-2) ?? null,
      dismissed: history.dismissed,
    };
  }
  async function getReadiness(
    context: ResumeServiceContext,
    id: string,
  ): Promise<ReadinessState> {
    if (!z.string().uuid().safeParse(id).success)
      throw new ResumeError("invalid_input");
    await authorizeWorkspace(context, "ats.view");
    const resume = await db.resume.findFirst({
      where: readinessWhere(context, id),
      select: { currentVersion: true, atsBreakdown: true },
    });
    if (!resume) throw new ResumeError("not_found");
    return readinessState(
      resume.currentVersion,
      readinessHistory(resume.atsBreakdown),
    );
  }
  async function runReadiness(
    context: ResumeServiceContext,
    id: string,
    input: unknown,
  ): Promise<ReadinessState> {
    const request = readinessRequestSchema.safeParse(input);
    if (!z.string().uuid().safeParse(id).success || !request.success)
      throw new ResumeError("invalid_input");
    await authorizeWorkspace(context, "ats.run");
    return withPersonalAuditTransaction(
      db,
      context.actor.userId,
      createAuditIntent(context, "resume.updated", id, { status: "succeeded" }),
      async (tx) => {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${id}))`;
        assertContext(context);
        const resume = await tx.resume.findFirst({
          where: readinessWhere(context, id),
          select: { currentVersion: true, atsBreakdown: true },
        });
        if (!resume) throw new ResumeError("not_found");
        if (resume.currentVersion !== request.data.expectedVersion)
          throw new ResumeError(
            "revision_conflict",
            "Save or reopen the current resume before checking readiness.",
          );
        const snapshot = await tx.resumeVersion.findUnique({
          where: {
            resumeId_versionNumber: {
              resumeId: id,
              versionNumber: resume.currentVersion,
            },
          },
          select: { id: true, content: true },
        });
        if (!snapshot) throw new ResumeError("not_found");
        const content = z.record(z.unknown()).safeParse(snapshot.content);
        const doc = editorDocumentSchema.safeParse(
          content.success ? content.data.editorDraft : null,
        );
        if (!doc.success)
          throw new ResumeError(
            "invalid_input",
            "Reopen and save this resume before checking readiness.",
          );
        const projection = readinessProjection(doc.data);
        const hints = readinessHints(doc.data);
        const inputHash = createHash("sha256")
          .update(JSON.stringify({ projection, hints }))
          .digest("hex");
        const history = readinessHistory(resume.atsBreakdown);
        const last = history.evaluations.at(-1);
        if (
          last?.resumeVersion === resume.currentVersion &&
          last.rubricVersion === READINESS_RUBRIC &&
          last.inputHash === inputHash
        )
          return readinessState(resume.currentVersion, history);
        if (history.evaluations.length >= 100)
          throw new ResumeError(
            "invalid_input",
            "This local resume has reached its retained assessment limit.",
          );
        const evaluation = readinessEvaluationSchema.parse({
          ...computeReadiness(projection, hints),
          id: randomUUID(),
          resumeId: id,
          resumeVersion: resume.currentVersion,
          versionId: snapshot.id,
          inputHash,
          evaluatedAt: new Date(now()).toISOString(),
        });
        history.evaluations.push(evaluation);
        const failed = new Set(
          evaluation.checks.filter((c) => !c.passed).map((c) => c.id),
        );
        history.dismissed = history.dismissed.filter((id) => failed.has(id));
        const root = z.record(z.unknown()).safeParse(resume.atsBreakdown);
        const metadata = JSON.parse(
          JSON.stringify({
            ...(root.success ? root.data : {}),
            readiness: history,
          }),
        ) as JsonObject;
        if (JSON.stringify(metadata).length > 2_000_000)
          throw new ResumeError(
            "invalid_input",
            "Retained assessment metadata is too large.",
          );
        assertContext(context);
        await tx.resume.update({
          where: { id },
          data: { atsBreakdown: metadata },
        });
        return readinessState(resume.currentVersion, history);
      },
    );
  }
  async function updateReadinessPreference(
    context: ResumeServiceContext,
    id: string,
    input: unknown,
  ): Promise<ReadinessState> {
    const request = readinessPreferenceSchema.safeParse(input);
    if (!z.string().uuid().safeParse(id).success || !request.success)
      throw new ResumeError("invalid_input");
    await authorizeWorkspace(context, "ats.run");
    return withPersonalAuditTransaction(
      db,
      context.actor.userId,
      createAuditIntent(context, "resume.updated", id, { status: "succeeded" }),
      async (tx) => {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${id}))`;
        assertContext(context);
        const resume = await tx.resume.findFirst({
          where: readinessWhere(context, id),
          select: { currentVersion: true, atsBreakdown: true },
        });
        if (!resume) throw new ResumeError("not_found");
        const history = readinessHistory(resume.atsBreakdown),
          last = history.evaluations.at(-1),
          data = request.data;
        if (
          resume.currentVersion !== data.expectedVersion ||
          last?.resumeVersion !== data.expectedVersion ||
          last.rubricVersion !== READINESS_RUBRIC ||
          last.id !== data.evaluationId
        )
          throw new ResumeError(
            "revision_conflict",
            "Recheck the current saved version before changing feedback.",
          );
        if (!last.checks.some((c) => c.id === data.issueId && !c.passed))
          throw new ResumeError(
            "invalid_input",
            "Choose a pending check from the current assessment.",
          );
        history.dismissed = history.dismissed.filter(
          (id) => id !== data.issueId,
        );
        if (data.dismissed) history.dismissed.push(data.issueId);
        const root = z.record(z.unknown()).parse(resume.atsBreakdown);
        await tx.resume.update({
          where: { id },
          data: {
            atsBreakdown: JSON.parse(
              JSON.stringify({ ...root, readiness: history }),
            ) as JsonObject,
          },
        });
        return readinessState(resume.currentVersion, history);
      },
    );
  }

  return {
    ...createReadabilityUseCases({
      db,
      now,
      authorize: authorizeWorkspace,
      assert: assertContext,
      audit: createAuditIntent,
    }),
    ...createAssessmentUseCases({
      db,
      now,
      authorize: authorizeWorkspace,
      assert: assertContext,
      audit: createAuditIntent,
      client: atsClient,
    }),
    ...createTailoringUseCases({
      db,
      now,
      authorize: authorizeWorkspace,
      assert: assertContext,
      audit: createAuditIntent,
      providers,
      getResume: getResumeById,
    }),
    ...createAtsUseCases({
      db,
      now,
      authorize: authorizeWorkspace,
      assert: assertContext,
      audit: createAuditIntent,
      providers,
    }),
    getReadiness,
    runReadiness,
    updateReadinessPreference,
    authorizeUpload: (context: ResumeServiceContext) =>
      authorizeWorkspace(context, "resume.create"),
    createResume,
    getResumeById,
    listResumes,
    updateResume,
    deleteResume,
    removeResume,
    restoreResume,
    downloadPdf,
    downloadDocx,
  };
}
