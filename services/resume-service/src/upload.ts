import { Worker } from "node:worker_threads";
import {
  ResumeError,
  resumeParseRequestSchema,
  type ParsedResumeContentDto,
  type ResumeParseRequest,
} from "./contracts.js";

/** A resume file to extract and parse, or a fetched job page to turn into text. */
export type UploadWorkerInput =
  | { fileBase64: string; mimeType: string; fileName: string }
  | { page: string; mime: string };

// Resume uploads and job links share one two-worker limit.
let active = 0;
/**
 * Runs untrusted content through the upload worker with heap, time and concurrency limits,
 * so slow input fails its own request instead of stalling every request in the service.
 * `fail` turns busy, slow and failed reads into the caller's error.
 */
export async function runUploadWorker(
  input: UploadWorkerInput,
  fail: (reason: "busy" | "slow" | "failed") => Error,
): Promise<unknown> {
  if (active >= 2) throw fail("busy");
  active++;
  try {
    return await new Promise((resolve, reject) => {
      // Same compiled worker in tsx development and built service; dev:personal
      // builds services first. CPU/memory limits isolate untrusted extraction.
      const worker = new Worker(
        new URL("../dist/upload-worker.js", import.meta.url),
        {
          workerData: input,
          env: {},
          resourceLimits: {
            maxOldGenerationSizeMb: 128,
            maxYoungGenerationSizeMb: 32,
          },
          execArgv: [],
        },
      );
      let settled = false;
      const done = (result: { value: unknown } | "slow" | "failed") => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        void worker.terminate();
        if (typeof result === "string") reject(fail(result));
        else resolve(result.value);
      };
      const timer = setTimeout(() => {
        done("slow");
      }, 8000);
      worker.once("message", (message: { value?: unknown }) => {
        done(message.value === undefined ? "failed" : { value: message.value });
      });
      worker.once("error", () => {
        done("failed");
      });
      worker.once("exit", () => {
        done("failed");
      });
    });
  } finally {
    active--;
  }
}

export async function parseUploadedResume(
  input: ResumeParseRequest,
): Promise<ParsedResumeContentDto> {
  const parsed = resumeParseRequestSchema.safeParse(input);
  if (!parsed.success) throw new ResumeError("invalid_input");
  const data = parsed.data;
  if (
    ![
      "application/pdf",
      "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      "text/plain",
      "text/markdown",
    ].includes(data.mimeType)
  )
    throw new ResumeError("unsupported_media_type");
  const base64 =
    data.fileBase64 ?? Buffer.from(data.rawText ?? "").toString("base64");
  if (
    !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(
      base64,
    ) ||
    !base64
  )
    throw new ResumeError("invalid_input");
  const length = Buffer.byteLength(base64, "base64");
  if (length > 10 * 1024 * 1024) throw new ResumeError("file_too_large");
  return (await runUploadWorker(
    { fileBase64: base64, mimeType: data.mimeType, fileName: data.fileName },
    (reason) =>
      reason === "busy"
        ? new ResumeError("resume_unavailable")
        : reason === "slow"
          ? // A slow read is not an unreadable file: say so, so the user retries instead of converting it.
            new ResumeError(
              "resume_unavailable",
              "Reading the file took too long. Retry.",
            )
          : new ResumeError(
              "invalid_input",
              "Could not extract readable text. Use an unencrypted text-based file.",
            ),
  )) as ParsedResumeContentDto;
}
