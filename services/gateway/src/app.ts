import { Hono, type Context } from "hono";
import { cors } from "hono/cors";
import { API_ROUTES, type ApiRoute } from "@resume-forge/shared-types";

/** Local personal-profile transport. Domain authorization stays in profile-service. */
export function createGatewayApp(
  request: typeof fetch = fetch,
  appOrigin = "http://localhost:3000",
) {
  const app = new Hono();
  app.use("*", async (c, next) => {
    c.header("Cache-Control", "no-store");
    c.header("Referrer-Policy", "no-referrer");
    await next();
  });
  app.use(
    "/api/v1/*",
    cors({
      origin: appOrigin,
      allowMethods: ["GET", "POST", "PUT", "DELETE"],
      allowHeaders: ["Authorization", "Content-Type", "X-Workspace-Id"],
      exposeHeaders: [
        "X-Request-Id",
        "X-Resume-Version",
        "Content-Disposition",
      ],
    }),
  );
  app.get("/api/v1/health", (c) =>
    c.json({
      data: {
        status: "ok",
        timestamp: new Date().toISOString(),
      },
    }),
  );
  for (const route of API_ROUTES)
    app.on([...route.methods], route.path, (c) => proxy(c, route));
  async function proxy(c: Context, route: ApiRoute) {
    const origin = c.req.header("Origin");
    if (origin && origin !== appOrigin)
      return c.json(
        { error: { code: "forbidden", message: "Origin unavailable." } },
        403,
      );
    const headers = new Headers();
    for (const name of [
      "Authorization",
      "Content-Type",
      "X-Workspace-Id",
      "Origin",
    ]) {
      const value = c.req.header(name);
      if (value) headers.set(name, value);
    }
    // Saved-version exports are binary; every other route answers JSON.
    const exportType = c.req.path.endsWith("/pdf")
      ? "application/pdf"
      : c.req.path.endsWith("/docx")
        ? "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
        : undefined;
    try {
      // Stream the bounded service input; do not buffer or log private bodies.
      const upstream = await request(
        `http://127.0.0.1:${route.service === "resume" ? "4003" : "4002"}${c.req.path}${new URL(c.req.url).search}`,
        {
          method: c.req.method,
          headers,
          ...(c.req.method === "GET"
            ? {}
            : { body: c.req.raw.body, duplex: "half" }),
          redirect: "manual",
          signal: AbortSignal.timeout(route.timeoutMs),
        },
      );
      const responseHeaders = new Headers({
        "Content-Type":
          exportType && upstream.ok ? exportType : "application/json",
        "Cache-Control": "no-store",
        "Referrer-Policy": "no-referrer",
      });
      if (exportType && upstream.ok) {
        for (const name of [
          "Content-Disposition",
          "X-Resume-Version",
          "X-Content-Type-Options",
        ]) {
          const value = upstream.headers.get(name);
          if (value) responseHeaders.set(name, value);
        }
      }
      const requestId = upstream.headers.get("X-Request-Id");
      if (requestId) responseHeaders.set("X-Request-Id", requestId);
      const retryAfter = upstream.headers.get("Retry-After");
      if (upstream.status === 429 && retryAfter && /^\d{1,6}$/.test(retryAfter))
        responseHeaders.set("Retry-After", retryAfter);
      return new Response(upstream.body, {
        status: upstream.status,
        headers: responseHeaders,
      });
    } catch {
      return c.json(
        {
          error: {
            code: `${route.service}_unavailable`,
            message: "Service is temporarily unavailable.",
          },
        },
        503,
      );
    }
  }
  app.notFound((c) =>
    c.json({ error: { code: "NOT_FOUND", message: "Route not found" } }, 404),
  );
  return app;
}
