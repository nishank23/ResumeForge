import test from "node:test";
import assert from "node:assert/strict";
import { gzipSync } from "node:zlib";
import {
  createJobLinkFetcher,
  createJobLinkLimiter,
  isPublicAddress,
  JOB_TEXT_LIMIT,
  parseJobLink,
  pinnedLookup,
} from "../dist/job-link.js";
import { extractJobText } from "../dist/job-page.js";
import { createResumeApp } from "../dist/app.js";
import { ResumeError } from "../dist/contracts.js";
import { withStall } from "./stall.mjs";

const PUBLIC = { address: "93.184.215.14", family: 4 };
const duties = Array.from(
  { length: 8 },
  (_, i) => `Own synthetic platform duty ${i} across APIs and data pipelines.`,
);
// Boards escape "<" inside JSON-LD so a description cannot close its script element.
const postingPage = `<!doctype html><html><head><title>Jobs &amp; careers</title>
<script type="application/ld+json">${JSON.stringify({
  "@context": "https://schema.org",
  "@graph": [
    { "@type": "Organization", name: "Example Org" },
    {
      "@type": "JobPosting",
      title: "Senior Backend Engineer",
      hiringOrganization: { "@type": "Organization", name: "Example Org" },
      description: `<p>We build &quot;synthetic&quot; systems.</p><ul>${duties
        .map((d) => `<li>${d}</li>`)
        .join("")}</ul><script>alert(1)</script>`,
    },
  ],
}).replaceAll("<", "\\u003c")}</script><style>.x{color:red}</style></head>
<body><nav>Home Jobs Login</nav><main>Ignored when JSON-LD exists</main></body></html>`;

function response(status, headers, body = "") {
  const bytes = typeof body === "string" ? Buffer.from(body) : body;
  let closed = false;
  return {
    status,
    headers,
    close: () => {
      closed = true;
    },
    get closed() {
      return closed;
    },
    body: (async function* () {
      for (let i = 0; i < bytes.length; i += 65_536)
        yield bytes.subarray(i, i + 65_536);
    })(),
  };
}
const html = (body) =>
  response(200, { "content-type": "text/html; charset=utf-8" }, body);
function fetcher(routes, answers = { "jobs.example.com": [PUBLIC] }) {
  const calls = [];
  const fetch = createJobLinkFetcher({
    resolve: async (host) => {
      if (!(host in answers)) throw new Error("ENOTFOUND");
      return answers[host];
    },
    transport: async (url, address) => {
      calls.push({ url: url.href, address });
      const next = routes[url.href];
      if (!next) throw new Error("ECONNREFUSED");
      return typeof next === "function" ? next() : next;
    },
  });
  return { fetch, calls };
}
const rejects = (promise, code, message) =>
  assert.rejects(promise, (error) => {
    assert.equal(error.code, code);
    if (message) assert.match(error.message, message);
    assert.match(
      error.message,
      /Paste the job description instead\.$|https:\/\//,
    );
    return true;
  });

test("only globally routable unicast addresses are public", () => {
  for (const address of [
    "127.0.0.1",
    "10.1.2.3",
    "172.20.0.1",
    "192.168.1.1",
    "169.254.169.254",
    "100.64.0.1",
    "0.0.0.0",
    "198.18.0.1",
    "224.0.0.1",
    "255.255.255.255",
    "::",
    "::1",
    "::ffff:127.0.0.1",
    "::ffff:8.8.8.8",
    "64:ff9b::7f00:1",
    "fe80::1",
    "fc00::1",
    "fd12:3456::1",
    "ff02::1",
    "2001:db8::1",
    "2001::1",
    "2002:7f00:1::1",
    "localhost",
    "",
  ])
    assert.equal(isPublicAddress(address), false, address);
  for (const address of ["8.8.8.8", "93.184.215.14", "2606:4700:4700::1111"])
    assert.equal(isPublicAddress(address), true, address);
});

test("links must be https on the default port without credentials or private hosts", () => {
  for (const [link, code] of [
    ["not a link", "job_link_invalid"],
    ["http://jobs.example.com/1", "job_link_invalid"],
    ["file:///etc/passwd", "job_link_invalid"],
    ["javascript:alert(1)", "job_link_invalid"],
    ["https://user:secret@jobs.example.com/1", "job_link_invalid"],
    ["https://jobs.example.com:8443/1", "job_link_invalid"],
    [`https://jobs.example.com/${"a".repeat(2050)}`, "job_link_invalid"],
    ["https://127.0.0.1/", "job_link_blocked"],
    ["https://2130706433/", "job_link_blocked"],
    ["https://0x7f.1/", "job_link_blocked"],
    ["https://[::1]/", "job_link_blocked"],
    ["https://[::ffff:a9fe:a9fe]/", "job_link_blocked"],
    ["https://intranet/", "job_link_blocked"],
    ["https://app.localhost/", "job_link_blocked"],
    ["https://printer.local/", "job_link_blocked"],
  ])
    assert.throws(() => parseJobLink(link), { code }, link);
  const url = parseJobLink(" https://jobs.example.com:443/role?id=1#apply ");
  assert.equal(url.href, "https://jobs.example.com/role?id=1");
});

test("the socket only ever connects to the checked address", () => {
  const lookup = pinnedLookup(PUBLIC);
  lookup("rebind.example.com", { all: true }, (error, addresses) => {
    assert.equal(error, null);
    assert.deepEqual(addresses, [PUBLIC]);
  });
  lookup("rebind.example.com", {}, (error, address, family) => {
    assert.equal(error, null);
    assert.equal(address, PUBLIC.address);
    assert.equal(family, 4);
  });
});

test("private DNS answers and private redirects are refused before any request", async () => {
  const { fetch, calls } = fetcher(
    {
      "https://jobs.example.com/a": response(302, {
        location: "https://metadata.example.com/latest",
      }),
      "https://jobs.example.com/b": response(301, {
        location: "http://jobs.example.com/plain",
      }),
      "https://jobs.example.com/c": response(302, {
        location: "https://169.254.169.254/latest/meta-data",
      }),
    },
    {
      "jobs.example.com": [PUBLIC],
      "metadata.example.com": [{ address: "169.254.169.254", family: 4 }],
      "split.example.com": [PUBLIC, { address: "10.0.0.5", family: 4 }],
      "v6.example.com": [{ address: "fd00::5", family: 6 }],
    },
  );
  await rejects(fetch("https://split.example.com/"), "job_link_blocked");
  await rejects(fetch("https://v6.example.com/"), "job_link_blocked");
  await rejects(fetch("https://missing.example.com/"), "job_link_unavailable");
  assert.equal(calls.length, 0);
  await rejects(fetch("https://jobs.example.com/a"), "job_link_blocked");
  await rejects(fetch("https://jobs.example.com/b"), "job_link_invalid");
  await rejects(fetch("https://jobs.example.com/c"), "job_link_blocked");
  // Only the three public first hops were requested, each pinned to the checked address.
  assert.deepEqual(
    calls.map((call) => [call.url, call.address]),
    ["a", "b", "c"].map((p) => [`https://jobs.example.com/${p}`, PUBLIC]),
  );
});

test("redirect chains are bounded and every hop is closed", async () => {
  const hops = Object.fromEntries(
    Array.from({ length: 6 }, (_, i) => [
      `https://jobs.example.com/${i}`,
      response(302, { location: `/${i + 1}` }),
    ]),
  );
  const { fetch, calls } = fetcher(hops);
  await rejects(
    fetch("https://jobs.example.com/0"),
    "job_link_unavailable",
    /redirects too many times/,
  );
  assert.equal(calls.length, 5);
  assert.ok(
    Object.values(hops)
      .slice(0, 5)
      .every((hop) => hop.closed),
  );
});

test("JobPosting data becomes reviewable text; scripts, styles and markup never leak", async () => {
  const { fetch } = fetcher({
    "https://jobs.example.com/role": response(302, {
      location: "https://jobs.example.com/role/1",
    }),
    "https://jobs.example.com/role/1": html(postingPage),
  });
  const result = await fetch("https://jobs.example.com/role");
  assert.equal(result.title, "Senior Backend Engineer");
  assert.equal(result.host, "jobs.example.com");
  assert.equal(result.truncated, false);
  assert.ok(
    result.text.startsWith(
      'Senior Backend Engineer — Example Org\nWe build "synthetic" systems.\n• Own synthetic platform duty 0',
    ),
    result.text,
  );
  for (const leaked of ["<", "alert", "color:red", "Home Jobs", "Ignored"])
    assert.ok(!result.text.includes(leaked), leaked);
});

test("pages without JobPosting data use their main text without navigation or footer", () => {
  const page = `<html><head><title>Role &#8211; Example</title></head><body>
    <header>Brand menu</header><nav>Jobs Teams</nav>
    <main><h1>Data Engineer</h1><p>Build synthetic&nbsp;pipelines.</p>
    <ul>${duties.map((d) => `<li>${d}</li>`).join("")}</ul></main>
    <footer>Privacy Terms</footer></body></html>`;
  const { title, text } = extractJobText(page);
  assert.equal(title, "Role – Example");
  assert.ok(
    text.startsWith("Data Engineer\nBuild synthetic pipelines.\n• Own"),
  );
  for (const chrome of ["Brand menu", "Jobs Teams", "Privacy Terms"])
    assert.ok(!text.includes(chrome), chrome);
});

test("unusable pages fail with a paste fallback: sign-in walls, non-HTML, empty shells, oversize", async () => {
  const shell = `<html><body><div id="root"></div><script>${"x".repeat(5000)}</script></body></html>`;
  const { fetch } = fetcher({
    "https://jobs.example.com/login": response(999, {}),
    "https://jobs.example.com/forbidden": response(403, {
      "content-type": "text/html",
    }),
    "https://jobs.example.com/file.pdf": response(200, {
      "content-type": "application/pdf",
    }),
    "https://jobs.example.com/app": html(shell),
    "https://jobs.example.com/huge": html("a".repeat(2 * 1024 * 1024 + 1)),
    "https://jobs.example.com/bomb": response(
      200,
      { "content-type": "text/html", "content-encoding": "gzip" },
      gzipSync(Buffer.alloc(3 * 1024 * 1024, 32)),
    ),
  });
  await rejects(
    fetch("https://jobs.example.com/login"),
    "job_link_unavailable",
    /sign-in/,
  );
  await rejects(
    fetch("https://jobs.example.com/forbidden"),
    "job_link_unavailable",
  );
  await rejects(
    fetch("https://jobs.example.com/file.pdf"),
    "job_link_unreadable",
    /not a web page/,
  );
  await rejects(
    fetch("https://jobs.example.com/app"),
    "job_link_unreadable",
    /No job description/,
  );
  await rejects(
    fetch("https://jobs.example.com/huge"),
    "job_link_unreadable",
    /too large/,
  );
  await rejects(
    fetch("https://jobs.example.com/bomb"),
    "job_link_unreadable",
    /too large/,
  );
  await rejects(
    fetch("https://jobs.example.com/unknown"),
    "job_link_unavailable",
  );
});

test("hostile markup is read in the worker, so it cannot stall other requests", async () => {
  // Unclosed tags make the page regexes quadratic: about 1.5 s on a laptop.
  const { fetch } = fetcher({
    "https://jobs.example.com/slow": html("<script".repeat(6_000)),
  });
  const { value, error, stall } = await withStall(() =>
    fetch("https://jobs.example.com/slow"),
  );
  assert.ok(stall < 500, `service thread stalled ${Math.round(stall)} ms`);
  assert.ok(
    value?.text || error?.code === "job_link_unreadable",
    String(error),
  );
});

test("plain text, legacy charsets and long postings are handled; long text is trimmed and flagged", async () => {
  const long = Array.from(
    { length: 400 },
    (_, i) => `Line ${i}: synthetic responsibility text.`,
  ).join("\n");
  const { fetch } = fetcher({
    "https://jobs.example.com/plain": response(
      200,
      { "content-type": "text/plain; charset=utf-8" },
      `Role\u0007 summary\r\n${duties.join("\r\n")}`,
    ),
    "https://jobs.example.com/latin": response(
      200,
      { "content-type": "text/html" },
      Buffer.concat([
        Buffer.from('<meta charset="windows-1252"><main>Caf'),
        Buffer.from([0xe9]),
        Buffer.from(` role. ${duties.join(" ")}</main>`),
      ]),
    ),
    "https://jobs.example.com/long": response(
      200,
      { "content-type": "text/plain" },
      long,
    ),
  });
  const plain = await fetch("https://jobs.example.com/plain");
  assert.ok(plain.text.startsWith("Role summary\nOwn synthetic"));
  const latin = await fetch("https://jobs.example.com/latin");
  assert.ok(latin.text.startsWith("Café role."));
  const trimmed = await fetch("https://jobs.example.com/long");
  assert.equal(trimmed.truncated, true);
  assert.ok(trimmed.text.length <= JOB_TEXT_LIMIT);
  assert.ok(trimmed.text.endsWith("synthetic responsibility text."));
});

test("per-user hourly limit uses a sliding window", () => {
  let time = 0;
  const limit = createJobLinkLimiter(2, () => time);
  assert.equal(limit("alice"), 0);
  time += 1000;
  assert.equal(limit("alice"), 0);
  assert.equal(limit("alice"), 3599);
  assert.equal(limit("bob"), 0);
  time = 3_600_000;
  assert.equal(limit("alice"), 0);
});

test("route authenticates, authorizes, validates, rate-limits and maps failures", async () => {
  const actor = { userId: "user-1" };
  let denied = false;
  const seen = [];
  const app = createResumeApp({
    personalEditorOnly: true,
    resolveActor: async (authorization) =>
      authorization
        ? { status: "authenticated", actor }
        : { status: "unauthenticated" },
    resumes: {
      authorizeUpload: async () => {
        if (denied) throw new ResumeError("forbidden", "Not allowed.");
      },
    },
    fetchJobLink: async (url) => {
      seen.push(url);
      if (url.includes("blocked")) parseJobLink("https://10.0.0.1/");
      return {
        text: "Synthetic role",
        host: "jobs.example.com",
        truncated: false,
      };
    },
    jobLinkLimit: createJobLinkLimiter(2),
  });
  const post = (body, authorization = "Bearer token") =>
    app.request("http://localhost/api/v1/resume/job-link", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...(authorization ? { Authorization: authorization } : {}),
      },
      body,
    });
  assert.equal(
    (await post('{"url":"https://jobs.example.com/1"}', "")).status,
    401,
  );
  for (const bad of ["not json", "{}", '{"url":""}', '{"url":"x","extra":1}'])
    assert.equal((await post(bad)).status, 422, bad);
  denied = true;
  assert.equal(
    (await post('{"url":"https://jobs.example.com/1"}')).status,
    403,
  );
  denied = false;
  const ok = await post('{"url":"https://jobs.example.com/1"}');
  assert.equal(ok.status, 200);
  assert.deepEqual((await ok.json()).data, {
    text: "Synthetic role",
    host: "jobs.example.com",
    truncated: false,
  });
  const refused = await post('{"url":"https://blocked.example.com/"}');
  assert.equal(refused.status, 422);
  assert.equal((await refused.json()).error.code, "job_link_blocked");
  const limited = await post('{"url":"https://jobs.example.com/2"}');
  assert.equal(limited.status, 429);
  assert.ok(Number(limited.headers.get("Retry-After")) > 0);
  assert.equal(seen.length, 2);
});
