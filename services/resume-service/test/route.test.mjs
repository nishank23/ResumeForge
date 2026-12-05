import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createResumeApp } from "../dist/app.js";

const mockActor = {
  userId: randomUUID(),
  personalWorkspaceId: randomUUID(),
  expiresAt: Date.now() + 60_000,
};

function createMockService() {
  const resumes = {
    authorizeUpload: async () => {},
    getResumeById: async (_context, id) => ({
      id,
      profileId: randomUUID(),
      workspaceId: mockActor.personalWorkspaceId,
      title: "My Saved Resume",
      templateId: "default",
      currentVersion: 1,
      status: "draft",
      atsScore: null,
      content: {
        title: "My Saved Resume",
        header: {
          fullName: "Test User",
          firstName: "Test",
          lastName: "User",
          headline: "Engineer",
          city: "",
          state: "",
          country: "",
          email: "test@example.com",
          phone: "",
          links: [],
        },
        sampleContact: { email: "test@example.com", phone: "" },
        sections: [],
      },
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    }),
    listResumes: async () => [
      {
        id: randomUUID(),
        profileId: randomUUID(),
        workspaceId: mockActor.personalWorkspaceId,
        title: "My Saved Resume",
        templateId: "default",
        currentVersion: 1,
        status: "draft",
        atsScore: null,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      },
    ],
    updateResume: async (_context, id, input) => ({
      id,
      profileId: randomUUID(),
      workspaceId: mockActor.personalWorkspaceId,
      title: input.title || "Updated Resume",
      templateId: input.templateId || "default",
      currentVersion: input.expectedVersion + 1,
      status: input.status || "draft",
      atsScore: null,
      content: input.content,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    }),
    deleteResume: async (_context, id) => ({
      deleted: true,
      id,
    }),
  };

  const resolveActor = async (auth) => {
    if (auth === "Bearer valid-token") {
      return { status: "authenticated", actor: mockActor };
    }
    return { status: "unauthenticated" };
  };

  const app = createResumeApp({ resolveActor, resumes });
  return { app, resumes };
}

test("unauthenticated parse requests return 401 with no-store", async () => {
  const { app } = createMockService();
  const res = await app.request("/api/v1/resume/parse", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ fileName: "test.txt", rawText: "Some resume text" }),
  });

  assert.equal(res.status, 401);
  assert.equal(res.headers.get("Cache-Control"), "no-store");
  assert.equal(res.headers.get("Referrer-Policy"), "no-referrer");
  assert.ok(res.headers.get("X-Request-Id"));

  const body = await res.json();
  assert.equal(body.error.code, "unauthenticated");
});

test("unsupported content-type returns 415", async () => {
  const { app } = createMockService();
  const res = await app.request("/api/v1/resume/parse", {
    method: "POST",
    headers: {
      "Content-Type": "text/html",
      Authorization: "Bearer valid-token",
    },
    body: "<h1>Resume</h1>",
  });

  assert.equal(res.status, 415);
  const body = await res.json();
  assert.equal(body.error.code, "unsupported_media_type");
});

test("POST /api/v1/resume/parse succeeds with valid JSON", async () => {
  const { app } = createMockService();
  const res = await app.request("/api/v1/resume/parse", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: "Bearer valid-token",
    },
    body: JSON.stringify({
      fileName: "resume.txt",
      rawText: "John Doe\nDeveloper",
    }),
  });

  assert.equal(res.status, 200);
  assert.equal(res.headers.get("Cache-Control"), "no-store");
  const body = await res.json();
  assert.ok(body.data);
  assert.ok(body.data.rawText.includes("John Doe"));
  assert.ok(body.requestId);
});

test("GET /api/v1/resume/:id returns resume details", async () => {
  const { app } = createMockService();
  const targetId = randomUUID();
  const res = await app.request(`/api/v1/resume/${targetId}`, {
    method: "GET",
    headers: {
      Authorization: "Bearer valid-token",
    },
  });

  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.data.id, targetId);
  assert.equal(body.data.title, "My Saved Resume");
});

test("GET /api/v1/resume lists user resumes", async () => {
  const { app } = createMockService();
  const res = await app.request("/api/v1/resume", {
    method: "GET",
    headers: {
      Authorization: "Bearer valid-token",
    },
  });

  assert.equal(res.status, 200);
  const body = await res.json();
  assert.ok(Array.isArray(body.data));
  assert.equal(body.data.length, 1);
  assert.equal(body.data[0].title, "My Saved Resume");
});

test("PUT /api/v1/resume/:id updates resume and returns 200", async () => {
  const { app } = createMockService();
  const targetId = randomUUID();
  const res = await app.request(`/api/v1/resume/${targetId}`, {
    method: "PUT",
    headers: {
      "Content-Type": "application/json",
      Authorization: "Bearer valid-token",
    },
    body: JSON.stringify({
      expectedVersion: 1,
      title: "Updated Title",
      content: {
        title: "Updated Title",
        header: {
          fullName: "Updated Name",
          firstName: "Updated",
          lastName: "Name",
          headline: "Lead Architect",
          city: "NYC",
          state: "NY",
          country: "",
          email: "updated@example.com",
          phone: "",
          links: [],
        },
        sampleContact: { email: "", phone: "" },
        sections: [],
      },
    }),
  });

  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.data.title, "Updated Title");
  assert.equal(body.data.currentVersion, 2);
});

test("DELETE /api/v1/resume/:id deletes resume and returns 200", async () => {
  const { app } = createMockService();
  const targetId = randomUUID();
  const res = await app.request(`/api/v1/resume/${targetId}`, {
    method: "DELETE",
    headers: {
      Authorization: "Bearer valid-token",
    },
  });

  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.data.deleted, true);
  assert.equal(body.data.id, targetId);
});

test("removed legacy routes are not served", async () => {
  const { app } = createMockService();
  const id = randomUUID();
  for (const [method, path] of [
    ["POST", "/api/v1/resume/import"],
    ["GET", `/api/v1/resume/${id}/download?format=json`],
    ["GET", `/api/v1/resume/${id}/versions`],
    ["POST", `/api/v1/resume/${id}/clone`],
    ["POST", `/api/v1/resume/${id}/tailor`],
    ["POST", `/api/v1/resume/${id}/gap-analysis`],
    ["GET", `/api/v1/resume/${id}/gap-analysis`],
    ["POST", "/api/v1/jd/parse"],
    ["POST", "/api/v1/jd"],
    ["GET", "/api/v1/jd/history"],
    ["GET", `/api/v1/jd/${id}`],
    ["DELETE", `/api/v1/jd/${id}`],
    ["DELETE", `/api/v1/jd/history/${id}`],
    ["POST", "/api/v1/resume/generate"],
    ["POST", `/api/v1/resume/${id}/suggest`],
    ["POST", `/api/v1/resume/${id}/apply-suggestion`],
    ["GET", `/api/v1/task-run/${id}`],
  ]) {
    const res = await app.request(path, {
      method,
      headers: {
        Authorization: "Bearer valid-token",
        "Content-Type": "application/json",
      },
      body: method === "GET" ? undefined : "{}",
    });
    assert.equal(res.status, 404, `${method} ${path}`);
  }
});
