export type ApiMethod = "GET" | "POST" | "PUT" | "DELETE";

/**
 * Every browser-reachable API route. The gateway, the resume service's
 * personal-editor gate and the browser session gate all read this table.
 */
export interface ApiRoute {
  /** Hono pattern. `:id` is one resume UUID segment. */
  readonly path: string;
  readonly methods: readonly ApiMethod[];
  readonly service: "profile" | "resume";
  /**
   * Gateway time limit for the upstream call. The browser waits a little
   * longer so the gateway's own error reaches the user.
   */
  readonly timeoutMs: number;
  /** The only query string the browser may send; none when absent. */
  readonly query?: RegExp;
}

const uuid = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
const resume = (
  path: string,
  methods: readonly ApiMethod[],
  timeoutMs = 10_000,
  query?: RegExp,
): ApiRoute => ({
  path: `/api/v1/resume${path}`,
  methods,
  service: "resume",
  timeoutMs,
  ...(query ? { query } : {}),
});
const version = /^version=[1-9][0-9]{0,8}$/;

export const API_ROUTES: readonly ApiRoute[] = [
  {
    path: "/api/v1/profile",
    methods: ["GET", "POST", "PUT"],
    service: "profile",
    timeoutMs: 10_000,
  },
  {
    path: "/api/v1/profile/draft",
    methods: ["PUT"],
    service: "profile",
    timeoutMs: 10_000,
  },
  resume("", ["GET", "POST"], 10_000, new RegExp(`^cursor=${uuid}$`, "i")),
  resume("/parse", ["POST"]),
  resume("/job-link", ["POST"], 20_000),
  resume("/:id", ["GET", "PUT", "DELETE"]),
  resume("/:id/restore", ["POST"]),
  resume("/:id/pdf", ["GET"], 30_000, version),
  resume("/:id/docx", ["GET"], 30_000, version),
  resume("/:id/readability", ["GET"]),
  resume("/:id/readability", ["POST"], 45_000),
  resume("/:id/readiness", ["GET", "POST"]),
  resume("/:id/readiness/preferences", ["PUT"]),
  resume("/:id/jd-match", ["GET", "POST"], 60_000),
  resume("/:id/ats-assessment", ["GET", "POST"], 60_000),
  resume("/:id/jd-match/preferences", ["PUT"]),
  resume("/:id/ai-rewrite", ["POST"], 60_000),
  resume("/:id/ai-rewrite/apply", ["POST"]),
  resume("/:id/tailoring", ["GET", "POST"]),
  resume("/:id/tailoring/cancel", ["POST"]),
  resume("/:id/tailoring/apply", ["POST"]),
];

const patterns = API_ROUTES.map(
  (route) => new RegExp(`^${route.path.replace(":id", "[0-9a-fA-F-]{36}")}$`),
);

/** Table row for a path without its query string, any method when omitted. */
export function findApiRoute(
  pathname: string,
  method?: string,
): ApiRoute | undefined {
  const upper = method?.toUpperCase();
  return API_ROUTES.find(
    (route, i) =>
      patterns[i]?.test(pathname) &&
      (upper === undefined || route.methods.some((m) => m === upper)),
  );
}

export function apiTimeoutMs(pathname: string, method: string): number {
  return findApiRoute(pathname, method)?.timeoutMs ?? 10_000;
}
