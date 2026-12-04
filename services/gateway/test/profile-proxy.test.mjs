import test from "node:test";
import assert from "node:assert/strict";
import { createGatewayApp } from "../dist/app.js";
test("forwards only profile routes, credentials and scoped headers without cookies", async () => {
  const calls = [];
  const app = createGatewayApp(async (url, options) => {
    calls.push({ url, options });
    return new Response(JSON.stringify({ data: { revision: 2 } }), {
      status: 201,
      headers: {
        "X-Request-Id": "synthetic-request",
        "Set-Cookie": "must-not-forward=x",
        "Cache-Control": "public",
      },
    });
  });
  const response = await app.request("/api/v1/profile", {
    method: "POST",
    headers: {
      Origin: "http://localhost:3000",
      Authorization: "Bearer synthetic",
      Cookie: "private=x",
      "Content-Type": "application/json",
      "X-Workspace-Id": "synthetic-workspace",
      "X-User-Id": "forged",
    },
    body: '{"fullName":"Synthetic"}',
  });
  assert.equal(response.status, 201);
  assert.equal(calls[0].url, "http://127.0.0.1:4002/api/v1/profile");
  assert.equal(
    calls[0].options.headers.get("Authorization"),
    "Bearer synthetic",
  );
  assert.equal(
    calls[0].options.headers.get("X-Workspace-Id"),
    "synthetic-workspace",
  );
  assert.equal(calls[0].options.headers.get("Cookie"), null);
  assert.equal(calls[0].options.headers.get("X-User-Id"), null);
  assert.equal(
    await new Response(calls[0].options.body).text(),
    '{"fullName":"Synthetic"}',
  );
  assert.equal(response.headers.get("Set-Cookie"), null);
  assert.equal(response.headers.get("Cache-Control"), "no-store");
  assert.equal(
    response.headers.get("Access-Control-Allow-Origin"),
    "http://localhost:3000",
  );
  assert.equal(response.headers.get("X-Request-Id"), "synthetic-request");
});
test("denies foreign origins, unconnected routes and unsupported methods", async () => {
  let calls = 0;
  const app = createGatewayApp(async () => {
    calls++;
    return new Response("{}");
  });
  assert.equal(
    (
      await app.request("/api/v1/profile", {
        headers: { Origin: "http://evil.invalid" },
      })
    ).status,
    403,
  );
  for (const path of [
    "/api/v1/profile/contact",
    "/api/v1/profile/complete",
    "/api/v1/profile/languages",
    "/api/v1/profile/experience/1/extra",
    "/internal/auth/resolve",
    "/api/v1/resumes",
  ])
    assert.equal((await app.request(path)).status, 404);
  // Section collections take GET/POST; entries take PUT/DELETE only.
  assert.equal(
    (await app.request("/api/v1/profile/skills/1", { method: "GET" })).status,
    404,
  );
  assert.equal(
    (await app.request("/api/v1/profile/skills", { method: "PUT" })).status,
    404,
  );
  assert.equal(
    (await app.request("/api/v1/profile", { method: "DELETE" })).status,
    404,
  );
  assert.equal(
    (await app.request("/api/v1/profile/draft", { method: "GET" })).status,
    404,
  );
  assert.equal(calls, 0);
});
test("preserves conflicts and query rejection; sanitizes transport failure", async () => {
  const app = createGatewayApp(async (url) => {
    assert.ok(url.endsWith("?profileId=foreign"));
    return new Response('{"error":{"code":"invalid_input"}}', { status: 422 });
  });
  assert.equal(
    (await app.request("/api/v1/profile?profileId=foreign")).status,
    422,
  );
  const conflict = createGatewayApp(
    async () =>
      new Response('{"error":{"code":"revision_conflict"}}', { status: 409 }),
  );
  assert.equal((await conflict.request("/api/v1/profile")).status, 409);
  const outage = createGatewayApp(async () => {
    throw Error("private connection details");
  });
  const response = await outage.request("/api/v1/profile");
  assert.equal(response.status, 503);
  assert.equal((await response.text()).includes("private"), false);
});
test("shell preflight accepts profile write headers; unrelated origins receive no access", async () => {
  const app = createGatewayApp();
  const response = await app.request("/api/v1/profile/draft", {
    method: "OPTIONS",
    headers: {
      Origin: "http://localhost:3000",
      "Access-Control-Request-Method": "PUT",
      "Access-Control-Request-Headers":
        "authorization,content-type,x-workspace-id",
    },
  });
  assert.equal(response.status, 204);
  assert.equal(
    response.headers.get("Access-Control-Allow-Origin"),
    "http://localhost:3000",
  );
  assert.ok(
    response.headers
      .get("Access-Control-Allow-Headers")
      .includes("Authorization"),
  );
  const denied = await app.request("/api/v1/profile", {
    method: "OPTIONS",
    headers: { Origin: "http://localhost:3002" },
  });
  assert.equal(denied.headers.get("Access-Control-Allow-Origin"), null);
});

for (const [format, type, body] of [
  ["pdf", "application/pdf", "%PDF-valid"],
  [
    "docx",
    "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    "PK\u0003\u0004valid",
  ],
])
  test(`private ${format} bytes, version and attachment headers survive proxy; no upstream cookies or cache leak`, async () => {
    const id = "11111111-1111-4111-8111-111111111111";
    const app = createGatewayApp(async (url, options) => {
      assert.equal(
        url,
        `http://127.0.0.1:4003/api/v1/resume/${id}/${format}?version=2`,
      );
      assert.equal(options.headers.get("Cookie"), null);
      return new Response(body, {
        headers: {
          "Content-Type": type,
          "X-Resume-Version": "2",
          "Content-Disposition": `attachment; filename=resume-v2.${format}`,
          "Set-Cookie": "forbidden=x",
          "Cache-Control": "public",
        },
      });
    });
    const r = await app.request(`/api/v1/resume/${id}/${format}?version=2`, {
      headers: {
        Origin: "http://localhost:3000",
        Authorization: "Bearer synthetic",
        Cookie: "private=x",
      },
    });
    assert.equal(await r.text(), body);
    assert.equal(r.headers.get("Content-Type"), type);
    assert.equal(r.headers.get("X-Resume-Version"), "2");
    assert.equal(r.headers.get("Cache-Control"), "no-store");
    assert.equal(r.headers.get("Set-Cookie"), null);
    assert.ok(
      r.headers
        .get("Access-Control-Expose-Headers")
        .includes("X-Resume-Version"),
    );
    const failing = createGatewayApp(
      async () =>
        new Response('{"error":{"code":"revision_conflict"}}', { status: 409 }),
    );
    const failed = await failing.request(
      `/api/v1/resume/${id}/${format}?version=2`,
    );
    assert.equal(failed.headers.get("Content-Type"), "application/json");
    assert.equal(failed.status, 409);
  });
test("DELETE/restore proxy keeps scoped body and approved preflight", async () => {
  const calls = [];
  const app = createGatewayApp(async (url, options) => {
    calls.push({ url, options });
    return new Response("{}");
  });
  const path = "/api/v1/resume/11111111-1111-4111-8111-111111111111";
  for (const [route, method] of [
    [path, "DELETE"],
    [`${path}/restore`, "POST"],
  ]) {
    await app.request(route, {
      method,
      headers: { "Content-Type": "application/json" },
      body: '{"expectedVersion":2}',
    });
    assert.equal(calls.at(-1).options.method, method);
    assert.equal(
      await new Response(calls.at(-1).options.body).text(),
      '{"expectedVersion":2}',
    );
  }
  const preflight = await app.request(path, {
    method: "OPTIONS",
    headers: {
      Origin: "http://localhost:3000",
      "Access-Control-Request-Method": "DELETE",
    },
  });
  assert.ok(
    preflight.headers.get("Access-Control-Allow-Methods").includes("DELETE"),
  );
});

test("master-profile section routes reach the profile service with body and scope headers", async () => {
  const calls = [];
  const app = createGatewayApp(async (url, options) => {
    calls.push({ url, method: options.method, body: options.body });
    return new Response('{"data":{}}');
  });
  const headers = {
    Authorization: "Bearer synthetic",
    "Content-Type": "application/json",
    "X-Workspace-Id": "synthetic-workspace",
  };
  for (const [method, path] of [
    ["GET", "/api/v1/profile/experience"],
    ["POST", "/api/v1/profile/education"],
    ["PUT", "/api/v1/profile/skills/abc"],
    ["DELETE", "/api/v1/profile/projects/abc"],
    ["POST", "/api/v1/profile/certifications"],
  ]) {
    const response = await app.request(path, {
      method,
      headers,
      ...(method === "GET" ? {} : { body: '{"expectedRevision":3}' }),
    });
    assert.equal(response.status, 200, path);
  }
  assert.deepEqual(
    calls.map((call) => [call.method, call.url]),
    [
      ["GET", "http://127.0.0.1:4002/api/v1/profile/experience"],
      ["POST", "http://127.0.0.1:4002/api/v1/profile/education"],
      ["PUT", "http://127.0.0.1:4002/api/v1/profile/skills/abc"],
      ["DELETE", "http://127.0.0.1:4002/api/v1/profile/projects/abc"],
      ["POST", "http://127.0.0.1:4002/api/v1/profile/certifications"],
    ],
  );
  assert.equal(
    await new Response(calls[3].body).text(),
    '{"expectedRevision":3}',
  );
});
