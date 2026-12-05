import { createAtsClient } from "./ats/assessment.js";
import { createAiProviders, loadAiSettings } from "./ats/ai.js";
import { serve } from "@hono/node-server";
import {
  assertRuntimeDatabaseRole,
  createDatabaseClient,
} from "@resume-forge/prisma-client";
import { createLocalActorResolver } from "@resume-forge/access-policy/server";
import { createResumeApp } from "./app.js";
import { aiUsageLimitsFromEnv, createAiUsageLimiter } from "./ai-usage.js";
import { createResumeUseCases } from "./resume.js";
import { loadResumeConfig } from "./config.js";

const config = loadResumeConfig();
const db = createDatabaseClient(config.databaseUrl, { timeoutMs: 5_000 });

await assertRuntimeDatabaseRole(db, "resume");

const resumes = createResumeUseCases(
  db,
  Date.now,
  undefined,
  createAiProviders(loadAiSettings()),
  createAtsClient(config.authKey),
);
let workerBusy = false;
// Each tick scans resumes for active runs; 5 s keeps that scan cheap when idle.
// shortcut: a run's batches each wait up to one tick; chain ticks after work if that latency matters.
const worker = setInterval(() => {
  if (workerBusy) return;
  workerBusy = true;
  void resumes
    .processTailoringJobs()
    .catch(() => {
      console.error(
        "Tailoring queue check failed; pending work will retry. No private request data was logged.",
      );
    })
    .finally(() => {
      workerBusy = false;
    });
}, 5000);
worker.unref();
process.once("exit", () => {
  clearInterval(worker);
});
const app = createResumeApp({
  personalEditorOnly: true,
  aiUsage: createAiUsageLimiter(aiUsageLimitsFromEnv(process.env)),
  appOrigin: config.appOrigin,
  resolveActor: createLocalActorResolver({
    endpoint: config.endpoint,
    key: config.authKey,
  }),
  resumes,
});

serve({ fetch: app.fetch, hostname: "127.0.0.1", port: config.port }, () => {
  console.log(
    `Resume service listening on http://localhost:${String(config.port)}`,
  );
});
