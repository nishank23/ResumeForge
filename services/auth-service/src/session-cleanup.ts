import type { createDatabaseClient } from "@resume-forge/prisma-client";

const DAY_MS = 86_400_000;

/**
 * Deletes whole refresh-session families whose newest expiry is more than
 * 30 days old, oldest first, at most `limit` families per call. A family is
 * deleted in one statement, so the Restrict rotation link (replacedById)
 * never points at a deleted row.
 */
export async function deleteExpiredSessionFamilies(
  db: ReturnType<typeof createDatabaseClient>,
  now = Date.now(),
  limit = 1_000,
): Promise<number> {
  const cutoff = new Date(now - 30 * DAY_MS);
  return db.$executeRaw`
    DELETE FROM "Session" WHERE "familyId" IN (
      SELECT "familyId" FROM "Session" GROUP BY "familyId"
      HAVING max("expiresAt") < ${cutoff}
      ORDER BY max("expiresAt") LIMIT ${limit}
    )`;
}

/** Runs the cleanup a minute after start, then daily. Never blocks exit. */
export function scheduleSessionCleanup(
  db: ReturnType<typeof createDatabaseClient>,
) {
  const run = () => {
    deleteExpiredSessionFamilies(db).catch(() => {
      console.error("Expired session cleanup failed; retrying tomorrow.");
    });
  };
  setTimeout(run, 60_000).unref();
  setInterval(run, DAY_MS).unref();
}
