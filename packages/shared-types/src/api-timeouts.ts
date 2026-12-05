/**
 * Gateway time limit for one API route, by path without its query string.
 * The gateway aborts the upstream call at this limit; the browser waits a
 * little longer so the gateway's own error reaches the user.
 */
export function apiTimeoutMs(pathname: string, method: string): number {
  if (/\/(pdf|docx)$/.test(pathname)) return 30_000;
  if (pathname.endsWith("/job-link")) return 20_000;
  if (pathname.endsWith("/readability") && method.toUpperCase() === "POST")
    return 45_000;
  if (/\/(ats-assessment|jd-match|ai-rewrite)$/.test(pathname)) return 60_000;
  return 10_000;
}
