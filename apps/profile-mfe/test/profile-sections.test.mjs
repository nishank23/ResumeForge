import assert from "node:assert/strict";
import test from "node:test";
import {
  EXPORT_FORMAT,
  candidatesFromExport,
  candidatesFromResume,
  createResumeSource,
  createSectionClient,
  exportProfile,
  fromValues,
  sectionDef,
  toValues,
  validate,
} from "../src/profile-sections.ts";

// Synthetic facts only; no real resume or contact data.
const workspaceId = "6f1c2e3a-1b2c-4d5e-8f90-123456789abc";
const entryId = "0d9b1c2e-3f4a-4b5c-9d6e-7f8091a2b3c4";
const profileId = "a1b2c3d4-e5f6-4a7b-8c9d-0e1f2a3b4c5d";
const none = () => ({
  experience: [],
  education: [],
  skills: [],
  projects: [],
  certifications: [],
});
const blank = { type: "doc", content: [] };
const dates = (over = {}) => ({
  startMonth: "",
  startYear: "",
  endMonth: "",
  endYear: "",
  current: false,
  yearOnly: false,
  ...over,
});
const entry = (over) => ({
  id: over.id,
  hidden: false,
  title: "",
  subtitle: "",
  location: "",
  employmentType: "",
  locationType: "",
  fieldOfStudy: "",
  grade: "",
  dates: dates(),
  description: blank,
  bullets: [],
  technologies: "",
  links: [],
  ...over,
});
const section = (kind, over) => ({
  id: `s-${kind}`,
  kind,
  label: kind,
  hidden: false,
  summary: blank,
  entries: [],
  groups: [],
  languages: [],
  ...over,
});
const draft = {
  synthetic: true,
  title: "Sample",
  header: {
    firstName: "Sam",
    lastName: "Example",
    headline: "",
    city: "",
    state: "",
    country: "",
  },
  sampleContact: { email: "sam@example.com", phone: "555-0100" },
  sections: [
    section("experience", {
      entries: [
        entry({
          id: "e1",
          title: "Platform Engineer",
          subtitle: "Example Co",
          location: "Remote",
          dates: dates({ startMonth: "3", startYear: "2021", current: true }),
          bullets: [
            { id: "b1", text: "Ran the build pipeline", hidden: false },
            { id: "b2", text: "Hidden fact", hidden: true },
          ],
        }),
        entry({ id: "e2", title: "Intern", subtitle: "", hidden: false }),
        entry({ id: "e3", title: "Hidden role", subtitle: "X", hidden: true }),
      ],
    }),
    section("education", {
      entries: [
        entry({
          id: "d1",
          title: "Example University",
          subtitle: "BSc",
          fieldOfStudy: "Computer Science",
          grade: "3.6",
          dates: dates({ startYear: "2015", endYear: "2019", yearOnly: true }),
        }),
      ],
    }),
    section("projects", {
      entries: [
        entry({
          id: "p1",
          title: "Sample Tool",
          description: {
            type: "doc",
            content: [
              {
                type: "paragraph",
                content: [{ type: "text", text: "A CLI." }],
              },
            ],
          },
          technologies: "TypeScript, Node.js",
          links: [{ id: "l1", label: "Code", url: "https://example.com/tool" }],
        }),
      ],
    }),
    section("skills", {
      groups: [
        {
          id: "g1",
          label: "Languages",
          items: [
            { id: "i1", text: "TypeScript", hidden: false },
            { id: "i2", text: "Go", hidden: true },
          ],
        },
      ],
    }),
  ],
};

test("form values round-trip and empty optional fields become null", () => {
  const def = sectionDef("experience");
  const values = toValues(def);
  assert.equal(values.isCurrent, false);
  values.title = "  Engineer ";
  values.company = "Example Co";
  values.bulletPoints = "One\n\n  Two  ";
  const payload = fromValues(def, values);
  assert.deepEqual(payload, {
    title: "Engineer",
    company: "Example Co",
    location: null,
    startDate: null,
    endDate: null,
    isCurrent: false,
    bulletPoints: ["One", "Two"],
  });
  assert.deepEqual(validate(def, payload), {});
  assert.deepEqual(fromValues(def, toValues(def, payload)), payload);
  assert.equal(toValues(sectionDef("skills")).proficiency, "Not stated");
});

test("validation names the field that blocks a save", () => {
  const def = sectionDef("experience");
  const base = fromValues(def, {
    ...toValues(def),
    title: "Engineer",
    company: "Co",
  });
  assert.equal(validate(def, { ...base, title: "" }).title, "Enter job title.");
  assert.equal(
    validate(def, { ...base, startDate: "2024-13" }).startDate,
    "Use YYYY or YYYY-MM.",
  );
  assert.match(
    validate(def, { ...base, startDate: "2024-05", endDate: "2023" }).endDate,
    /end date on or after/,
  );
  assert.match(
    validate(def, {
      ...base,
      startDate: "2024",
      endDate: "2024",
      isCurrent: true,
    }).endDate,
    /current role/,
  );
  const project = sectionDef("projects");
  const p = fromValues(project, {
    ...toValues(project),
    name: "X",
    description: "Y",
    url: "notaurl",
  });
  assert.equal(validate(project, p).url, "Use a full https:// link.");
});

test("section client sends the workspace and revision and checks responses", async () => {
  const calls = [];
  const replies = [];
  const request = async (path, options) => {
    calls.push({
      path,
      method: options.method ?? "GET",
      headers: options.headers,
      body: options.body,
    });
    const [status, body] = replies.shift();
    return new Response(JSON.stringify(body), { status });
  };
  const client = createSectionClient(request, workspaceId);
  const skill = {
    id: entryId,
    name: "Go",
    category: "General",
    proficiency: "Not stated",
  };
  replies.push([201, { data: { profileId, revision: 4, entry: skill } }]);
  const added = await client.add(
    "skills",
    { name: "Go", category: "General", proficiency: "Not stated" },
    3,
  );
  assert.equal(added.revision, 4);
  assert.equal(calls[0].path, "/api/v1/profile/skills");
  assert.equal(calls[0].method, "POST");
  assert.equal(calls[0].headers.get("X-Workspace-Id"), workspaceId);
  assert.equal(JSON.parse(calls[0].body).expectedRevision, 3);

  replies.push([
    200,
    { data: { profileId, revision: 5, deletedEntryId: entryId } },
  ]);
  assert.deepEqual(await client.remove("skills", entryId, 4), { revision: 5 });
  assert.equal(calls[1].method, "DELETE");
  assert.deepEqual(JSON.parse(calls[1].body), { expectedRevision: 4 });

  replies.push([409, { error: { code: "revision_conflict", message: "x" } }]);
  await assert.rejects(client.update("skills", entryId, skill, 4), {
    code: "revision_conflict",
  });
  replies.push([
    200,
    { data: { profileId, revision: 6, entry: { ...skill, extra: true } } },
  ]);
  await assert.rejects(client.add("skills", skill, 5), { code: "unavailable" });
  replies.push([
    200,
    { data: { profileId, revision: 6, deletedEntryId: "other" } },
  ]);
  await assert.rejects(client.remove("skills", entryId, 5), {
    code: "unavailable",
  });
});

test("saved-resume import maps visible facts only and flags gaps and duplicates", () => {
  const existing = none();
  existing.skills = [
    { id: entryId, name: "typescript", category: "x", proficiency: "y" },
  ];
  const found = candidatesFromResume({ editorDraft: draft }, existing);
  const byHeading = Object.fromEntries(found.map((c) => [c.heading, c]));
  assert.deepEqual(Object.keys(byHeading).sort(), [
    "BSc · Example University",
    "Intern",
    "Platform Engineer · Example Co",
    "Sample Tool",
    "TypeScript",
  ]);
  assert.deepEqual(byHeading["Platform Engineer · Example Co"].payload, {
    title: "Platform Engineer",
    company: "Example Co",
    location: "Remote",
    startDate: "2021-03",
    endDate: null,
    isCurrent: true,
    bulletPoints: ["Ran the build pipeline"],
  });
  assert.equal(byHeading.Intern.problem, "Missing company or organization");
  const edu = byHeading["BSc · Example University"].payload;
  assert.equal(edu.startDate, "2015");
  assert.equal(edu.endDate, "2019");
  assert.equal(edu.gpa, "3.6");
  const project = byHeading["Sample Tool"].payload;
  assert.deepEqual(project.technologies, ["TypeScript", "Node.js"]);
  assert.equal(project.url, "https://example.com/tool");
  assert.equal(project.description, "A CLI.");
  assert.equal(byHeading.TypeScript.duplicate, true);
  assert.equal(byHeading.TypeScript.payload.proficiency, "Not stated");
  // Contacts and identity never become profile facts.
  assert.doesNotMatch(
    JSON.stringify(found),
    /sam@example|555-0100|"Sam"|Sam Example/,
  );
  assert.deepEqual(
    candidatesFromResume({ editorDraft: { bad: true } }, none()),
    [],
  );
  assert.deepEqual(candidatesFromResume(null, none()), []);
});

test("profile download holds professional facts only and re-imports for review", () => {
  const entries = none();
  entries.certifications = [
    {
      id: entryId,
      name: "Cloud Basics",
      issuer: "Example Org",
      issueDate: "2023",
      expiryDate: null,
      credentialUrl: null,
      sortOrder: 0,
    },
  ];
  const json = exportProfile(
    { fullName: "Sam Example", location: "Remote", professionalSummary: null },
    entries,
    new Date("2026-12-04T00:00:00Z"),
  );
  const data = JSON.parse(json);
  assert.equal(data.format, EXPORT_FORMAT);
  assert.deepEqual(data.certifications, [
    {
      name: "Cloud Basics",
      issuer: "Example Org",
      issueDate: "2023",
      expiryDate: null,
      credentialUrl: null,
    },
  ]);
  assert.doesNotMatch(json, /sortOrder|"id"|email|phone/);
  const back = candidatesFromExport(json, none());
  assert.equal(back.length, 1);
  assert.equal(back[0].duplicate, false);
  assert.equal(candidatesFromExport(json, entries)[0].duplicate, true);
  assert.deepEqual(candidatesFromExport("{", none()), []);
  assert.deepEqual(
    candidatesFromExport(
      JSON.stringify({ format: "other", version: 1 }),
      none(),
    ),
    [],
  );
});

test("resume source keeps only well-formed rows from the workspace library", async () => {
  const seen = [];
  const source = createResumeSource(async (path, options) => {
    seen.push([path, options.headers.get("X-Workspace-Id")]);
    return new Response(
      JSON.stringify({
        data: path.endsWith("/resume")
          ? [
              { id: entryId, title: "Platform" },
              { id: "bad", title: "x" },
              null,
            ]
          : { id: entryId, content: { editorDraft: draft } },
      }),
    );
  }, workspaceId);
  assert.deepEqual(await source.list(), [{ id: entryId, title: "Platform" }]);
  assert.equal((await source.content(entryId)).editorDraft.title, "Sample");
  await assert.rejects(source.content("../x"), { code: "not_found" });
  assert.deepEqual(seen, [
    ["/api/v1/resume", workspaceId],
    [`/api/v1/resume/${entryId}`, workspaceId],
  ]);
});
