import { serve } from "@hono/node-server";
import {
  createDatabaseClient,
  assertRuntimeDatabaseRole,
} from "@resume-forge/prisma-client";
import { loadConfig } from "./config.js";
import { createGoogleProvider } from "./google.js";
import { createAuthApp } from "./app.js";
import { scheduleSessionCleanup } from "./session-cleanup.js";

const config = loadConfig();
const db = createDatabaseClient(config.DATABASE_URL, { timeoutMs: 3_000 });
try {
  await assertRuntimeDatabaseRole(db, "auth");
} catch {
  await db.$disconnect();
  throw new Error(
    "Restricted auth database access unavailable. Run pnpm db:runtime:init and check local database status.",
  );
}
scheduleSessionCleanup(db);
const origin = `http://localhost:${String(config.AUTH_SERVICE_PORT)}`;
const provider =
  config.GOOGLE_CLIENT_ID && config.GOOGLE_CLIENT_SECRET
    ? createGoogleProvider(
        config.GOOGLE_CLIENT_ID,
        config.GOOGLE_CLIENT_SECRET,
        `${process.env.RESUME_FORGE_RUNTIME === "cloud" ? config.appOrigin : origin}/api/v1/auth/google/callback`,
      )
    : undefined;
const app = createAuthApp({
  db,
  provider,
  appOrigin: config.appOrigin,
  profileServiceKey: config.profileServiceKey,
});
serve(
  {
    fetch: app.fetch,
    port: config.AUTH_SERVICE_PORT,
    hostname: ["docker", "cloud"].includes(
      process.env.RESUME_FORGE_RUNTIME ?? "",
    )
      ? "0.0.0.0"
      : "127.0.0.1",
  },
  () => {
    console.log(`Auth service listening on ${origin}`);
  },
);
