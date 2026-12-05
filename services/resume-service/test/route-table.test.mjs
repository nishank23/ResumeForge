import test from "node:test";
import assert from "node:assert/strict";
import { API_ROUTES, apiTimeoutMs } from "@resume-forge/shared-types";
import { createResumeApp } from "../dist/app.js";
import { createGatewayApp } from "../../gateway/dist/app.js";
import { createSessionController } from "../../../packages/shared/src/auth/session.ts";

const id = "33333333-3333-4333-8333-333333333333";
const json = (data, status = 200) =>
  new Response(JSON.stringify(data), { status });

// One concrete request per table row and method, plus routes no gate may accept.
const cases = API_ROUTES.flatMap((route) =>
  route.methods.map((method) => {
    const query = ["version=1", `cursor=${id}`].find((q) =>
      route.query?.test(q),
    );
    const path = route.path.replace(":id", id);
    return { route, method, path, url: query ? `${path}?${query}` : path };
  }),
);
const unknown = [
  { method: "GET", url: `/api/v1/resume/${id}/versions` },
  { method: "POST", url: "/api/v1/jd" },
  { method: "DELETE", url: "/api/v1/profile" },
];

async function signedInSession(request) {
  // Auth calls (refresh, me) get a valid grant; API calls go to `request`.
  const session = createSessionController({
    request: async (url, init) => {
      if (!String(url).includes("/api/v1/auth/")) return request(url, init);
      return String(url).endsWith("/me")
        ? json({
            data: {
              id: "11111111-1111-4111-8111-111111111111",
              workspaceId: "22222222-2222-4222-8222-222222222222",
              name: "Synthetic",
              isOnboarded: true,
            },
          })
        : json({ data: { accessToken: "a".repeat(64), expiresIn: 300 } });
    },
    exclusive: (operation) => operation(),
    notifyLogout() {},
  });
  await session.restore();
  return session;
}

test("gateway, resume gate and session gate accept exactly the route table", async () => {
  const upstream = [];
  const gateway = createGatewayApp(async (url) => {
    upstream.push(url);
    return json({ data: {} });
  });
  const resume = createResumeApp({
    resolveActor: async () => ({ status: "unauthenticated" }),
    resumes: {},
    personalEditorOnly: true,
  });
  const sent = [];
  const session = await signedInSession(async (url) => {
    sent.push(url);
    return json({ data: {} });
  });

  for (const { route, method, path, url } of cases) {
    const label = `${method} ${url}`;
    upstream.length = 0;
    const viaGateway = await gateway.request(url, { method });
    assert.equal(viaGateway.status, 200, label);
    assert.deepEqual(
      upstream,
      [`http://127.0.0.1:${route.service === "resume" ? 4003 : 4002}${url}`],
      label,
    );

    const direct = await resume.request(url, { method });
    if (route.service === "resume") assert.notEqual(direct.status, 404, label);
    else assert.equal(direct.status, 404, label);

    sent.length = 0;
    await session.requestApi(url, { method });
    assert.equal(sent.length, 1, label);
    assert.equal(apiTimeoutMs(path, method), route.timeoutMs, label);
  }

  for (const { method, url } of unknown) {
    const label = `${method} ${url}`;
    upstream.length = 0;
    assert.equal((await gateway.request(url, { method })).status, 404, label);
    assert.equal(upstream.length, 0, label);
    assert.equal((await resume.request(url, { method })).status, 404, label);
    await assert.rejects(
      session.requestApi(url, { method }),
      /Invalid API path/,
      label,
    );
  }
  // A query string the table does not list is refused by the browser gate.
  await assert.rejects(
    session.requestApi(`/api/v1/resume/${id}?version=1`),
    /Invalid API path/,
  );
});
