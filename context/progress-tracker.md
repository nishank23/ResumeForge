# Current progress

## ASCII animation on phones and touch screens — 2026-12-06

On `codex/mobile-ascii-animation`, after #32.
- **Why.** Phones, tablets and windows 768 px wide or narrower showed static ASCII on the sign-in scene, the library start card and the upload panel. Shared `AsciiSpotlight` did not mount the Performative `AsciiHero` canvas when the screen was narrow or the pointer was coarse. The other Performative components already worked on mobile.
- **Change.** With the user's approval, the canvas runs on every device. Reduced motion, quiet mode, offscreen fields and hidden tabs still get the static field. Touch screens get no cursor spotlight: upstream follows `mousemove` only, so the spotlight would stick at the last tap.
- **Cost.** A copy of the upstream render loop, run on a Mac at device pixel ratio 2: the 375×812 phone field is 3.6k glyphs at about 3 ms per frame. The 1440×900 desktop field, which already shipped, is 15.4k glyphs at about 12.5 ms. The field draws 10 frames per second.

Verified: shared tests 21/21, lint and typecheck pass. The new `ascii-spotlight.test.mjs` renders the field for a phone, a touch screen, a narrow window and a desktop, and all four animate. Under reduced motion and quiet mode all four stay static. The phone case fails on the previous build. The full browser UI suite passed 274 checks. In the built-in browser with the mobile preset (375×812, touch), the sign-in and library canvases animate, a synthetic mouse move does not light the field, and quiet mode stays static. At desktop width the spotlight follows the mouse. No real phone was tested.

## Audit fixes 1–3: worker-only parsing, disk snapshots, Compose drift — 2026-12-06

On `codex/audit-fixes-2`, from the second repo audit.
- **Slow input no longer stalls the resume service.** Two parsers ran on the service thread with regexes that slow down with the square of the input length: resume text parsing (80k unbroken letters took 13 s) and job page reading (140k characters of unclosed `<script` took 16.5 s). While they ran, every request in the service waited. Parsing now runs inside the upload worker after extraction, and fetched job pages are read there too. One runner, `runUploadWorker` in `upload.ts`, applies the 8 s limit, the heap limits and the shared two-worker cap. Page reading moved unchanged to `job-page.ts`, which has no imports, so the worker still starts in about 35 ms (21 ms warm).
- **Daily disk snapshots.** Everything lived on one disk with no copy elsewhere. Resource policy `resumeforge-daily` now snapshots disk `resumeforge-demo` every day at 03:00 UTC, keeps 14 days, and keeps snapshots if the disk is deleted. The first runs on 2026-12-07; none has been restored yet. See [cloud deployment](../docs/cloud-deployment.md).
- **Compose changes can no longer ship silently.** Releases never updated `/opt/resumeforge/compose.cloud.yaml`, so #22's web tmpfs change (32m to 64m) never reached the VM. The bundle now carries the repository file, and `deploy-cloud.sh` stops before load, backup or tags when it differs from the VM copy. With approval, the current file was installed on the VM; the old one is kept as `compose.cloud.yaml.20261014.bak`. Nothing restarted; web gets 64m on the next release. See [CI/CD](../docs/ci-cd.md).

Verified: resume-service tests 141/141, deploy tests 23/23, lint and typecheck pass. New tests: parsing 30k unbroken letters and reading 6,000 unclosed `<script` tags leave the service thread responsive (longest stall under 500 ms; about 1.5 s without the fix), and a changed Compose file stops the release before load, backup or tags. Each new test fails with its fix removed.

## Deploy image leak; #29 deployed — 2026-12-05

The first deploy of `ae14a45` (#29) stopped at the disk check before any change: 2.0 GB free of 30 GB. Ten untagged old app/web images held about 14 GB. Each deploy moves `ci-rollback` to the image it replaces; the previous rollback image had already lost its `release-*` tag, so it was left with no tag, and the cleanup only removed `release-*` tags. Backups were not the cause (20 archives, 4.7 MB).

With approval, the ten images were removed by ID (`docker image rm`, no force), leaving 16 GB free. The current release, `ci-rollback`, `forge-studio:cloud-sequential` (still used by the stopped bootstrap and credentials containers) and the database image were kept. The re-run deploy succeeded: release `ae14a45…-2` is healthy and public health returns 200. As expected, the old script then left the previous rollback pair untagged (about 1.8 GB).

On `codex/deploy-image-leak`: after a healthy release, `deploy-cloud.sh` runs `docker image prune --force`, which removes only untagged images that no container uses. Its first healthy deploy removes the pair above. Deploy tests 12/12; the healthy-release case fails without the prune, and failed, rolled-back and preflight-stopped releases prune nothing.

## Optional tailoring questions follow the JD again — 2026-12-05

On `codex/experience-jd-ranking`, after #29.
- **Why.** #29 removed the `/jd-match` preflight, which had supplied the JD terms, so the optional "Add experience I left out" questions fell back to resume order.
- **Shared JD reading.** Sanitizing, section splitting and the keyword catalog moved unchanged from `services/resume-service/src/jd-parser.ts` to `packages/resume-core/src/jd-terms.ts`. `parseJdText` now builds on `readJdText`, so the server and the browser share one implementation.
- **Ranking.** `jdTerms(text)` returns the keyword set the retired local match scored: the required terms when the JD labels any, otherwise every catalog term it names. `TailoringDialog` memoizes it on the pasted text and passes it to `experiencePrompts`. Entries that mention a term get questions first. Entries with no match are skipped while any entry matches. With no match, resume order remains. The cap stays at three questions.
- **No request.** Ranking runs in the browser. Start still sends the JD and only confirmed facts.
- **Harness.** The synthetic tailoring view lists an unrelated Support Analyst role before Backend Developer.

Verified: resume-core tests 17/17, resume MFE tests 77/77 and resume-service tests 139/139, including the unchanged JD parser tests. Lint and typecheck pass for those three packages, and the workspace builds. New tests: `jdTerms` keeps only labelled required terms and otherwise returns all, with aliases and word boundaries; a pasted JD moves a matching entry ahead of an earlier unrelated one. In the synthetic harness, questions 1–3 cover Backend Developer and Invoice Review Tool, never the earlier Support Analyst. A JD that names no saved role puts Support Analyst first. No request was logged. The full browser UI suite passed 274 checks, including two new ranking checks.

## Audit fixes 1–3: tailoring start, paid AI quota, list load — 2026-12-05

On `codex/audit-fixes`, from the repo audit.
- **Tailoring Start works again.** Start and opening the optional questions first posted the JD to `/jd-match`, which now answers 410 `assessment_retired`, so every Start failed before queueing. The dialog no longer runs that preflight. The server already rejects a stale saved version with "Resume changed. Save or reopen it before tailoring." The questions now come from saved entries in resume order, not ranked by JD terms.
- **Paid AI calls keep their quota slot.** The route refunded any client error, including a version conflict or a full history found after a paid Gemini or ATS call, so the daily cap did not bound spend. Provider clients now mark the request (`paidCallTracker` in `ai-usage.ts`) right before sending, and the route refunds only failures before that mark. Busy-gate refunds are unchanged.
- **Full histories no longer dead-end.** At 100 retained job-fit results or suggestions, every new paid result was refused. Both now keep the newest rows that fit the 100-row and 2 MB bounds.
- **Lighter list and worker scan.** `listResumes` omits `atsBreakdown` (up to 2 MB per row, 50 rows per page) and the tailoring worker's 5 s scan selects only IDs.

Verified: resume-service unit tests 139/139, editor DB tests 25/25, resume DB tests 8/8. New tests: a paid failure keeps the only slot (429 next), Gemini and ATS clients mark only when they send, a full assessment history trims by count and by size, and a full suggestion history keeps the newest 100 in PostgreSQL. The two quota tests fail with the guard or the ATS mark removed. The tailoring dialog was checked in the synthetic UI harness: Start sends one request and shows review; a stale version shows the error and queues nothing. The full browser UI suite was not run (its CDP helper is not installed here).

## Slower tailoring poll; deploy stops on runtime grant changes — 2026-12-05

On `codex/tailoring-poll`, split from `codex/housekeeping` (#27), which keeps the session cleanup.
- **Tailoring poll.** The worker now checks for queued tailoring every 5 s instead of every 1 s. Each check scans resumes for an active run, so idle database work drops five-fold. The cost: each batch of a run can start up to 5 s later, and a run has about three batches.
- **Deploy guard.** `deploy-cloud.sh` never runs bootstrap, so it never re-provisions runtime roles, and every service refuses to start when its grants differ from `RUNTIME_GRANTS`. The schema fingerprint now also hashes `packages/prisma-client/dist/runtime-access.js`. A grant change stops the deploy before the backup or any container change, like a schema change, and needs a reviewed migration release.

## Smaller production app image — 2026-12-05

On `codex/slim-image`. The `cloud-runtime` stage was the whole build stage: every dev dependency, the pnpm store, Prisma's download cache and all sources. A new `prod-deps` stage reinstalls the six services' production dependencies offline from the build stage's store. The runtime stage starts from the same pinned Node base and copies only `dist`, `docker/`, `scripts/`, package manifests, the Prisma schema and migrations, pnpm and those dependencies.
- `prisma` moved from dev to runtime dependencies of prisma-client, because bootstrap runs `prisma migrate deploy` from this image. The lockfile changed only by that move.
- The integration `test` service now uses the `checks` image, which still has test sources and dev dependencies.
- The VM was not touched.

Measured locally on arm64; CI builds amd64:
- Unpacked image: 1657 MiB before, 1055 MiB after.
- `docker save | gzip -1`, the size that travels to the VM: 380 MiB before, 241 MiB after.

Kept:
- The deploy schema fingerprint (Prisma files, `runtime-roles.mjs`, `bootstrap.mjs`, `credentials.mjs`) is identical, so deploy does not stop for a migration review.
- The app container still runs as user `node`, read-only, with all capabilities dropped, no `.env`, `.local`, `.git` or `check_resumes`, and the same healthcheck.

Verified: a ci-cloud.sh-style compose run (the same compose files plus a local arm64 platform override) brought the stack up healthy. Bootstrap applied migrations and verified all five roles, and the integration suite passed 10/10. Deploy tests passed 22/22.

## One route table for every gate — 2026-12-05

On `codex/route-table`, after `codex/remove-legacy`. `API_ROUTES` in `packages/shared-types/src/api-routes.ts` has one row per route: path, methods, upstream service, time limit and allowed query. The gateway registers its proxies from it, the resume service's personal gate allows only its resume rows, and the session's `requestApi` checks path, method and query against it. `apiTimeoutMs` now reads the same rows. Routes, methods, upstreams and time limits are unchanged.

One deliberate change: the browser gate used to accept any lowercase `/api/v1/...` path. It now refuses routes the gateway would 404, such as the removed legacy routes, before sending.

`route-table.test.mjs` sends every row and method through all three gates and checks the upstream port and time limit. Unknown routes must be refused by all three. With the old session gate restored, the test fails. Verified: gateway 12/12, shared 19/19, resume-service 134/134, resume client 75/75, repo typecheck and lint 36/36.

## Legacy resume routes removed — 2026-12-05

User-approved, on `codex/remove-legacy`. The personal allowlist and the gateway already blocked these, so no live screen used them:
- Routes removed from the resume service: import, download, versions, clone, tailor, gap-analysis, `/jd*` history, generate, suggest, apply-suggestion and task-run, plus their use cases in `resume.ts`.
- Modules removed: suggestion-engine, generator-contracts, gap-analyzer, gap-contracts, ats-scorer, formatter, content-mapper and extractor, their tests, and the dead import/JD/tailor schemas. `jd-parser` stays, because tailoring and ATS use it.
- Prisma models and the 27 permission names are unchanged.
- `resume.test.mjs` now creates resumes through the live editor route. It keeps the isolation, conflict and audit checks and drops only the removed version, download and clone checks.
- A route test proves all 17 removed paths return 404.
- The parse route now sets `X-Request-Id` before authentication, like the other routes.

## Database suites fixed and run in CI — 2026-12-05

On `codex/db-tests-ci`. Before, CI never ran a database suite, and the editor suite had 9 of 24 failing on `main`:
- Tests posted to the retired `POST /jd-match` and `POST /readiness` routes, which answer 410 `assessment_retired`.
- Tailoring tests hit the default 5 per day tailoring limit, because no AI usage limiter was injected.

Test-only fixes in `editor.db.test.mjs`:
- The harness injects `createAiUsageLimiter` with high limits and a synthetic Job fit client.
- JD checks now use `/ats-assessment`: version scoping, replay without provider egress, consent, owner isolation, model-switch refresh, and revision conflicts.
- Readiness evaluations and search vectors can only be created by the retired POST use cases, which still exist and feed the live GET, preferences and RLS paths. The tests now create them by calling those use cases directly as the owner, and also assert that the retired HTTP POSTs return 410 and do no provider work.
- Two assertions now match the product since the Job fit change (2d75278): Job fit only shows an assessment of the current saved version, and a tailored copy carries no generic readiness score.
- No isolation, RLS or audit assertion was removed.

CI: `docker/ci-cloud.sh` builds the CI-only `db-checks` image (the pinned pgvector PG 18 image plus Node, pnpm and the built workspace). It runs `docker/db-checks.sh` with `--network none`, which starts a throwaway cluster on loopback and runs every database suite.

Pass counts, local PostgreSQL, before and after:
- editor: 15/24 before, 24/24 after.
- Unchanged and passing: prisma-client 14/14, workspace 22/22, profile 106/106, resume `test:db` 35/35.
- In the `db-checks` container (arm64, local Docker), all six suites passed in 28 s: the five above plus auth 12/12.

## Uploads of 8–10 MB and slow reads — 2026-12-05

On `codex/upload-limits`.
- nginx accepted request bodies up to 11 MB, but the browser sends files as base64 JSON, so a 10 MB file is about 13.4 MB. Uploads of 8–10 MB got nginx's HTML 413. `client_max_body_size` is now 15m, matching resume-service's 15,000,000-byte parse limit. The web container's `/tmp` tmpfs, where nginx buffers request bodies, goes from 32m to 64m.
- The upload worker loaded pdfjs-dist and mammoth for every file, including TXT and Markdown. It now imports each parser only in its own branch. A text parse dropped from 528 ms cold and 64 ms warm to 30 ms and 16 ms.
- When the 8-second read limit fires, the service now returns 503 `resume_unavailable` with "Reading the file took too long. Retry." instead of calling the file unreadable, and the import dialog shows that message.

Verified:
- Five forced full `pnpm test` runs passed 30/30 tasks. "POST /api/v1/resume/parse succeeds with valid JSON" took 55–99 ms, against 674–1,175 ms in three runs on `main`. It did not fail locally on `main`; the risk is on slower CI and the VM.
- Upload tests 6/6, including the timeout message with mocked timers. Resume client 76/76. Docker tests 22/22. Typecheck and lint pass.
- Not verified on the VM: a real 8–10 MB upload through nginx. The web container's `mem_limit` is still 32m, and tmpfs pages count toward it, so two large uploads at once may hit that limit.

## Busy AI gate no longer costs quota or fails tailoring — 2026-12-05

On `codex/ai-busy-retry`. Resume-service allows two Gemini calls at a time per process; a third got `AiUnavailable("AI is busy")`. That error still used the user's daily AI quota, although nothing was sent, and a tailoring batch that met it was marked failed.

Now the gate throws `AiBusy`, a subclass of `AiUnavailable`, so the 503 response is unchanged. `atsRequest` refunds the reserved quota on `AiBusy`. In `processTailoringJobs`, a busy batch has its lease released, its attempt count restored and its status set back to `queued`, without an audit event because nothing changed for the user. The next tick retries it; the run's expiry still ends a run that stays busy.

Verified: new route test (a busy rewrite with a 1/day cap is followed by a successful one, then 429) and new editor DB test (the busy batch stays queued with the same attempts and no lease, then reaches `ready`). Both fail against the old code. Resume-service unit tests 169/169, `test:db` 35/35, typecheck and lint pass. Editor DB suite 16/25: the 9 failures are the same ones that fail on `main` (retired `/jd-match` and the default tailoring limit) and are fixed separately on `codex/db-tests-ci`.

## Sign-in starts no longer fill server memory — 2026-12-05

On `codex/oauth-stateless`. Auth-service kept every started Google sign-in in an in-memory map capped at 1,000 for 10 minutes. Anyone could call `GET /api/v1/auth/google/url` 1,000 times and block every sign-in with 429 "Sign-in is busy" for 10 minutes.

The map is gone. The OAuth state, PKCE verifier and expiry now live in the existing httpOnly `oauth_binding` cookie (path `/api/v1/auth`, SameSite=Lax, Secure on https, 10 minutes). The callback requires the query `state` to equal the cookie's state and the expiry to be in the future before exchanging the code, then deletes the cookie. A forged or mismatched callback leaves the cookie, so it cannot cancel a real sign-in.

Trade-off: the server no longer remembers used states. A callback replayed with a captured copy of the cookie now reaches Google, which rejects reused authorization codes. A normal browser has already dropped the cookie and gets `invalid_callback`.

Verified: auth DB suite 13/13, with a new check that 2,000 URL requests all return 200 and a later sign-in still succeeds, and that missing, empty, mismatched and malformed state are rejected without a code exchange. With the old map restored, that check fails and later sign-ins are blocked. Actor tests 5/5, cloud cookie test 1/1, typecheck and lint pass.

## DOCX downloads and slow AI checks — 2026-12-05

From the repository audit. On `codex/client-path-timeouts`:
- DOCX downloads were blocked in the browser. The session's path allowlist only accepted `/pdf?version=N`, so every "Download DOCX" failed before any request was sent. It now accepts `/(pdf|docx)?version=N`.
- The browser stopped waiting after 10 seconds for Job fit, JD match and AI rewrite, while the gateway allows 60 seconds (job links: 20). A slow Gemini answer showed an error, and each retry used another AI quota slot. Gateway and browser now read one table, `apiTimeoutMs` in shared-types. The browser adds 5 seconds so the gateway's own error reaches the user.
- A new resume client test sends PDF, DOCX and next-page requests through the real session gate. Earlier tests injected a fake request, which is how the DOCX bug passed CI.

Verified: shared 19/19, resume client 75/75, gateway tests, typecheck and lint pass. With the old DOCX pattern restored, the new shared and resume client tests both fail.

## Audit worker no longer stops the app at startup — 2026-12-05

The deploy of `42cabc6` (job posting links, PR #14) was rolled back. Production stayed on `768b806` and is healthy. The new app started every service, then about 30 seconds later the audit worker logged "failed to start/run" and exited. The launcher stops the whole app when any child exits, so the container restarted until Compose marked it unhealthy. The restored previous image hit the same failure first, so the rollback reported "operator attention", but it recovered on a later restart.

Cause: the worker checked its database role once before its retry loop, with a 3-second query limit. Right after the deploy's backup check the 1 GB VM is swapping, so that first query can time out. Inside the loop, every pass already checks the role and retries on any error. On `codex/audit-worker-start` the one-time check is removed, so a slow database means "unavailable; retrying" instead of a stopped app. No audit intent is claimed until the per-pass role check passes.

The same run lost its deployment log to a one-off `Permission denied (publickey)` from IAP. `deploy-remote.sh` now tries the log read three times.

Verified locally: with the database stopped, the worker kept running and logged "unavailable; retrying". It claimed batches once the database started and stopped cleanly on SIGTERM. Worker tests 8/8 and deploy-remote tests 5/5.

## Job posting links — 2026-12-04

On `codex/jd-link-intake`. Job fit and Tailoring have an optional "Job posting link" field. "Read posting" calls `POST /api/v1/resume/job-link`, which fills the editable job description box. The user reviews the text, and can undo the import while it is unedited. No AI runs and nothing is stored until they start a check.

Server guards are in `job-link.ts`:
- https on port 443 only, with no credentials and no private-looking host names.
- Every DNS answer must be a globally routable unicast address, and the socket is pinned to the checked address.
- Each of at most 4 redirects is checked again.
- HTML or plain text only, 2 MB after decompression, 12 seconds, no cookies.
- 20 requests per user per hour.

Extraction prefers schema.org `JobPosting` data and falls back to the page's main text without navigation. Failures, such as sign-in-only LinkedIn or Indeed pages, script-only pages and non-HTML links, say to paste the description instead. [Contract](../docs/api-reference.md#job-posting-links--2026-12-04).

Verified:
- Service tests 11/11: address ranges, URL forms (including numeric and IPv6 hosts), private DNS answers and redirects, redirect limit, extraction, sign-in walls, a gzip bomb, charsets, trimming, rate limit, and route auth, authorization, validation and error mapping.
- Gateway 12/12; frontend unit 74/74.
- Component browser suite: 272 checks, with link import, Undo and the error state in the tailoring dialog at 1440/768/390 px and in Job fit; screenshots reviewed.
- One live read of `example.com` used the real HTTPS path and correctly reported no job description.

Not checked: real job boards (Greenhouse, Lever, Workday).

## Deploy no longer depends on the SSH session — 2026-12-04

The deploy of `3032138` failed without changing production. The IAP SSH session dropped about two minutes in, but the VM unit kept running because systemd owned it. Its output was still piped to that dead session (`systemd-run --pipe`). When the backup helper printed its final line at 19:37, the write failed, the helper exited non-zero and the deploy stopped before swapping images. Production stayed on `cb22356`. The VM journal shows the unit exited with status 1; `systemctl show` had reported "success" only because `--collect` had already removed the unit.

On `codex/deploy-detach`. `docker/deploy-remote.sh` now starts the unit with its output going to the VM journal and with `RemainAfterExit`. It polls the unit over short IAP sessions, tolerating dropped polls, then prints the journal and returns the real exit status. It never stops a running unit. The deploy job timeout rises from 60 to 90 minutes so the polling deadline (60 minutes) fits after build and upload.

Verified: `docker/test/deploy-remote.test.mjs` 5/5 with a fake `gcloud`. It covers dropped polls on a successful run, a failed run's status and log, an unconfirmed start, a missing unit, lost contact, the deadline and release-id validation. `deploy-cloud.test.mjs` still passes 12/12.

## Deploy health wait — 2026-12-04

The deploy of `de74f99` (DOCX export, PR #13) was rolled back. All services were listening within about 90 seconds, but the app container stayed in `health: starting` for the full 4-minute wait. The restored release was also briefly reported unhealthy, then passed its probes about 4 minutes after it started. The public route stayed healthy afterwards.

The VM has 964 MB of RAM and was 488 MB into swap. This release's backup check took 12 minutes instead of 4, and the previous healthy release needed 3m35s of its 4 minutes. Once warm, probes take about 1 second. `docker/deploy-cloud.sh` (shipped with each release) now gives the app 8 minutes to pass a probe in both deploy and rollback. The installed Compose healthcheck is unchanged. Deploy script tests: 12/12. A larger VM would remove the swap pressure; that is a cost decision for the owner.

## Saved DOCX export — 2026-12-04

On `codex/docx-export`. The saved editor version now downloads as an editable Word file as well as a PDF. `GET /api/v1/resume/:id/docx?version=N` uses the same owner, version, audit, no-store and gateway contract as the PDF route, and both exports share the bounded two-worker render pool. `resume-docx-template.ts` renders with `docx` 9.16.2 from the same saved document. `resume-render-model.ts` now holds the visible-section, date and rich-text rules shared by the PDF template, the DOCX template and the readability projection, so all three agree on what is shown. The file carries no author metadata. XML-invalid control characters are removed, unsafe link schemes are rejected by the schema, and more than 200,000 characters or 15 MB fails as `export_too_large`.

UI: the editor offers "Download Word (DOCX)" in its More menu (saves first when there are unsaved edits); each library row has a PDF/Word download menu. The shared `DropdownMenu` now opens upward when the viewport has no room below. The library table no longer clips row menus.

Verified: uncached `turbo run lint typecheck test build`, 60/60 tasks. DOCX round-trip tests parse the generated file back with `mammoth` and check reading order against the readability projection, links, bold text, nested lists, Unicode (accents, CJK, emoji), 100 bullets, control-character removal and size limits. The database suite's PDF/DOCX client → gateway → service subtest passes. Its 8 readiness/JD/tailoring/vector subtests fail the same way on `main` and are unrelated. Component browser suite 259 checks at 1440/1366/1024/800/768/390 px, with screenshots reviewed. Not checked: opening the file in Microsoft Word or Google Docs, and page breaks.

## Deploy prunes old release images — 2026-12-04

The first deploy of `e7ea7d0` stopped at the disk preflight: 1.1 GB free of 30 GB, because every earlier release image (2.6–4.3 GB each) was still kept. With approval, the old release and experiment tags and the build cache were removed by hand, which freed about 12 GB, and the deploy was rerun. `docker/deploy-cloud.sh` now untags older `release-*` images after a healthy release, keeping the new release and `ci-rollback`. It never touches volumes or backups. Deploy script tests: 12/12.

## Dependency security patches — 2026-12-04

On `codex/dep-security`. Same-major bumps: `hono` ^4.13.16, `@hono/node-server` ^1.19.19, `react-router` ^7.18.5, `vite` ^6.4.4, Prisma packages 7.10.1 (ships patched `deepmerge-ts`/`mysql2`). `pnpm-workspace.yaml` overrides set floors for transitive `cross-spawn`, `effect`, `fast-uri`, `source-map-js`, `adm-zip`, `undici` and `ws`. resume-service `@types/react` now matches its React 19.3.0 runtime, which keeps every workspace on one types version. `pnpm audit` went from 57 advisories (27 in production dependencies) to 4.

Verified: uncached `turbo run lint typecheck test build`, 60/60 tasks and 418/418 tests; Prisma database suite 14/14 on local PostgreSQL. `pnpm peers check` shows only the earlier `eslint` 9 / `@eslint/js` 10 mismatch. The Prisma schema and migrations are unchanged, so the deploy schema fingerprint stays the same.

Open: `zod` GHSA-mrhx-c7xc-m3w5 is fixed only in 4.6.6 (a major upgrade across 9 packages; request body limits bound the input). `@hono/node-server` GHSA-rmxm-3fg6-px4f is fixed only in 2.x and affects `serveStatic`, which no service uses. Dev-only `minimatch` needs a major through lint/type tooling.

## Saved PDF readability — 2026-10-26

Implemented on `codex/resume-readability` from personal `main`. Improve now starts with Readability beside Job fit. The explicit check renders the actual current saved PDF and compares visible source fragments with extracted text/order. It shows a readable result or measured issues plus a plain-text page preview. Dirty/new resumes save first; opening/saving never automatically renders or calls AI. Existing hover AI, direct icons and JD tailoring remain. [Contract](../docs/resume-readability.md).

Verified: frontend production build; shared-types/shared and owner-service/gateway builds; frontend/service/gateway TypeScript and lint. Service suite 148/148, frontend unit 71/71, shared session 18/18 and gateway 9/9. Component browser suite 247 checks across 1440, 768 and 390 px passed, including tab keys, initial actions, version/dirty/save/cache/error guards, safe text, real page controls and long-preview scrolling without text overlap. Screenshots were reviewed and the active tab/desktop width/mobile scrolling corrected. The signed-in native local stack checked the existing synthetic `forge-quality-import-qa`, recovered its actual one-page PDF and reloaded the stored result at version 1. No content edit or provider request was needed. Private configuration is unchanged. No GitHub push, merge or production deployment; this does not prove production capacity or universal ATS acceptance.

## Improve opens with ATS guidance — 2026-10-23

The builder now opens in Improve. The latest current-version ATS evidence score leads, followed by the checked job's tailoring action and up to three missing/uncertain actual-JD requirements, with required evidence first. Full quotations stay in a secondary disclosure. Edit resume returns to writing and the existing hover AI. Empty/stale/loading/error states never invent a number or trigger a paid request. Compact default controls fit the first screen at 1440×800, 768×1024 and 390×844.

New assessments retain their trimmed JD in private owner-scoped metadata, verify it against its stored hash, and restore it for later tailoring without another assessment call. Historical rows without JD text stay readable. An explicitly selected JD takes precedence over older completed tailoring runs; another active job is disclosed and kept intact until the user finishes or cancels it. No scoring formula, model, provider configuration, migration or deployment change.

Verified: resume frontend and owner-service builds, TypeScript and lint; 66 frontend unit tests; 9 owner-boundary tests; 208 synthetic browser checks, including default Improve, score/action geometry, visible guidance, saved-JD reuse, old metadata, completed/active prior jobs, dirty/error guards and preserved hover/icons/motion. Desktop/phone screenshots reviewed. Signed-in localhost verification showed Improve selected and ATS/JD controls visible without a click. No provider calls, merge or production deployment.


## Icon controls and coordinated motion — 2026-10-23

Skills now exposes the floating edit controls previously excluded by the builder. Selected content uses direct edit, move up/down, visibility and delete icons, with tooltips, accessible names, disabled ordering boundaries and the existing deletion confirmation. Section moves reuse the same immutable editor mutations. AI remains limited to supported prose. Narrow phones show one labeled AI row and one complete five-icon row.

Shared CSS adds ready-page entrances across sign-in/profile/library/editor, panel/dialog openings, context-action arrival and one AI light sweep. Entrances are finite and do not delay content or use new dependencies. OS reduced motion, Studio quiet mode and printing suppress decoration. The paper releases clipping after its entrance so later hover actions remain visible.

Verified: all five frontend/shared builds; frontend/shared lint and TypeScript; 65 frontend unit tests; 190 synthetic browser checks including Skills editing, icon actions, boundary moves, deletion confirmation, responsive geometry, real motion frames, both reduced-motion settings and print isolation. Desktop and phone screenshots reviewed. No provider calls, merge or production deployment for this UI work.

## Hover AI toolbar repair — 2026-10-23

Restored the existing floating action bar inside the resume canvas instead of inline above it. Real mouse reproduction previously measured a static toolbar 234 px above the summary footer; the corrected bar is absolutely positioned 6 px below its target. Work-entry hover follows the same anchor. Text buttons now fit their labels while preserving phone target sizes. Click/keyboard actions and the existing scoped AI dialog remain.

Verified: frontend TypeScript, lint and production build; 160 synthetic browser checks, including responsive summary/entry geometry and label fit at 1440, 768 and 390 px. No provider call was needed. Updated the existing private ATS review branch; no merge or production deployment.

## Current ATS replacement — 2026-10-23

Personal checkout `/Users/nishankbansal/Downloads/ResumeForge`, feature branch `codex/ats-service`, based on `ux-ui-improvment`. The user selected existing Gemini instead of a new subscription after reviewing documented API prices. Implemented an isolated private ATS service, version-bound owner endpoint and compact Job fit UI. Legacy score creation is retired; hover AI and reviewed tailoring remain. [Contract and investigation evidence](../docs/ats-assessment.md).

Verified: full workspace build and lint/typecheck; 38 ATS service tests; 8 owner-boundary tests; 65 frontend unit tests and 151 browser assertions. Six live synthetic Gemini cases passed: five focused quality cases and a larger owner-projection/client smoke test. These covered negation, nursing credentials, synonyms, hashed IDs and insufficient experience. Docker safeguard tests 17/17 and configuration/task tests 7/7 passed. Full workspace unit test run passed all 30 tasks (381 tests in package summaries; unchanged tasks may be cached). The added gateway isolation regression also passed, bringing its suite to 8 tests. Linux amd64 container CI [39944975782](https://github.com/nishank23/ResumeForge/actions/runs/39944975782) passed on runtime commit `efe86f4`, including real database-owned assessment persistence, private ATS authentication and fail-closed provider configuration. Deployment was skipped. No merge or production deployment has occurred for this branch. The dated baseline below remains historical.

Updated 2026-10-18. The organization checkout is on feature. Guided, confirmed experience intake now extends the tailoring flow. The saved-source JD tailoring slice and approved Gemini 3.8 Flash writing/review upgrade are implemented. Later roadmap phases remain planned. Development uses native pnpm watchers.

## Implemented baseline

- [x] Google session, personal library, reviewed resume intake, saved editing/versions, delete/undo and current owner PDF.
- [x] Local readiness/JD scores, optional paid Gemini evidence/scoped rewriting and private exact-version vector retrieval.
- [x] Forge Studio themes, device preference, shared Performative adapters, three saved template styles and generic page loaders.
- [x] Full local Docker packaging. Production/shared integration remains incomplete.

Source evidence and missing scope: [implementation audit](../docs/implementation-audit.md). Latest merged organization baseline: PR #9, merge cd08f37. Its earlier checks included 90 UI tests and 15 Docker build tasks; these are historical results, not new 2026-10-14 runtime checks.

## Current preparation

- [x] Created and checked out feature from organization/main; published organization/feature.
- [x] Removed organization docker-setup and fixes remote branches after proving both tips were already in main. No open organization PRs referenced them. Personal remotes and other local worktrees remain intact.
- [x] Drafted the phased JD-to-application plan, source coverage, architecture seams, evidence-review UI and acceptance gates.
- [x] Titled the shared plan Forge Studio Product Roadmap and removed Git repository/branch/worktree details. The first slice was subsequently approved; later phases remain planned.
- [x] Consolidated active docs, archived old roadmap/handoffs/reference reports and repeated logs, and retained operational/domain contracts. Corrected obsolete branch/provider/paused-design directions.
- [x] Reviewed the 96 tracked Markdown files. Archived 58 retired documents and snapshotted 13 replaced guides; 39 guides remain in active locations. All 1,315 local link targets resolve, and 250 active link/anchor checks pass. Whitespace checks pass; setup README, runtime source and managed agent blocks are preserved. No app/provider/database tests were run for this documentation-only work.
- [x] Approved and implemented the first saved-resume + pasted-JD slice: source evidence, whole-source Gemini writing/review, reviewed selections, independent-copy save and current PDF. [Contract and manual checklist](../docs/full-resume-tailoring.md).

## Important unresolved work

Legacy suggestions, client-authored Apply and the other gated legacy handlers were removed on 2026-12-05. Bounded full tailoring and a persisted leased queue are implemented; dedicated distributed tasks, seniority/gap calibration, master-profile importer, URL ingestion, DOCX export, personal tracker, billing and cover letters remain unfinished.

Shared contact permissions/events, roles/consent and safe business runtime remain incomplete. Actual exported-file checks, readable pagination, hosted identity, backups/retention and production cost limits remain release work. The reported Docker app-level AI failure still needs its exact action/error; prior fictional provider probes succeeded.

All earlier chronological evidence is in [the archive](../docs/archive/README.md). Current task ownership is in [development-status.md](development-status.md).

## Phase 1 slice verification — 2026-10-14

- [x] Native managed database started without reset or credential reprovisioning. Stopped only the Event Management listeners on 3000/4000 after explicit user approval. Forge's `pnpm dev:personal` runs the MFEs/services at localhost:3000–3003/4000–4003. Docker is not running or required for source watching.
- [x] Shared-types/resume-service/gateway builds, resume MFE build/typecheck, resume-service/MFE lint and whitespace checks passed. No schema migration, new dependency/provider or expanded runtime grant.
- [x] Automated checks: resume-service 90 tests, tailoring 6 tests, resume MFE 50 tests, gateway 6 tests, disposable restricted-role database flow 21 tests; all passed. Database tests cover ownership, queue replay/lease, source isolation, per-change selection, atomic audit rollback, duplicate Apply, stale versions, cancellation, restart recovery, sanitized provider failure and copied PDF.
- [x] Live Chrome check: Google sign-in, synthetic text import/save, paid Gemini suggestions, stored-result reopening after browser restart, 3 grounded proposals, individual rejection/preview and independent named-copy save. Source remained version 1. No real resume or contact fixture was sent to Gemini or committed.
- [x] Desktop and 390×844 review checked visually. Mobile body scroll width equals client width (320px), with 1,721px of scrollable content and visible footer actions. Temporary viewport override reset.
- [ ] Full keyboard, light/reduced-motion and long real-resume review remain manual release checks. PDF rendering/owner/version handling passed automated DB/client/gateway checks. Browser download-event verification timed out; the resumed browser adapter could not attach its debugger to the saved-copy tab, so download completion remains manual. This is a browser-control limitation, not evidence of a provider/PDF failure.
- [x] Resumed final checks: source listeners remain running on 3000/4000/4003; current MFE build/typecheck and service/MFE lint passed. Checked 261 active local documentation targets with zero missing paths; whitespace checks passed.

Changes remain uncommitted on feature; no Git publish was requested for this slice. Synthetic browser-test resumes remain local for manual inspection. Updated setup features, product roadmap, contracts, audit and indexes distinguish this slice from later phases.

## Complete-source writer verification — 2026-10-14

- [x] User-approved Gemini 3.8 Flash writes against all saved visible professional facts; Flash-Lite remains for small edits/semantic analysis. Existing private paid Gemini configuration and runtime grants are preserved.
- [x] Complete field coverage, entry-local evidence IDs, numbers, negation, technology/identity/contact exclusion and source-length bounds precede independent semantic fact/detail review. One correction pass is allowed; final rejected fields retain originals with explicit warnings. Private draft/review payloads are not public proposals and clear on terminal states.
- [x] Reviewed section ordering puts work/projects/skills before education without losing any section or shifting hidden slots. Work chronology, contacts, education content and template settings remain unchanged. Rewritten imported descriptions retain bullet-list structure.
- [x] Source/proposed word counts, fields checked/rewritten, thin-source guidance and retained-original warnings appear in Review. Progress distinguishes writing, checking and correction. Historical v1 proposals remain readable/applicable with the original model path.
- [x] Fresh automated verification: 90 resume-service tests, 13 tailoring tests, 23 disposable restricted-database tests, 50 resume MFE tests and 6 gateway tests: **182 passed**. Service/shared-types/gateway/MFE builds and service/MFE lint passed. Tests cover complete coverage, invalid citations, cross-entry claims, numeric/negation/identity rejection, bullet/section preservation, deterministic concurrent leases, staged private drafts, correction, final-original fallback, cancellation during review, idempotent copy save, source isolation and audit rollback.
- [x] Paid model responds live. The supplied local CV was processed through the same PDF-text parser, professional projection, full writer/review/correction, selected-preview application and PDF renderer. Latest trial checked 15 professional fields, rewrote 10, retained 2 rejected originals and preserved every source entry. Professional prose was 213 words before and 228 after. All three jobs, both projects and education titles survived export. Input and output were one page; rendered output was inspected for readable spacing. Missing Data Engineer skills remained gaps. This is one CV/JD test, not broad quality calibration. No real fixture/proposal or key was added to Git.
- [x] Live signed-in browser: reopened the stored 3.8 result after reload, confirmed model/word-count/thin-source disclosure, saved an independent named copy at version 1, opened it and downloaded PDF. The actual downloaded file is valid one-page A4 PDF. This resolves the earlier browser download-verification limitation for this trial.
- [x] 264 active local documentation targets resolve; whitespace checks pass. README, roadmap, decisions, editing/API/data/architecture and tailoring guide reflect the model and bounded lifecycle.
- [ ] Broader role/career-length corpus, long/multi-page export parity, complete keyboard/light/reduced-motion coverage, dedicated additional-fact intake/master import and commercial usage accounting remain follow-on work. If the imported source has no visible summary, add one in the editor before requesting its rewrite. Current source remains the fact authority; there is no guaranteed employer ATS score.

Native pnpm development remains running at localhost:3000. Changes remain uncommitted on feature; no publish was requested for this upgrade.

## Browser schema mismatch — 2026-10-14

- [x] Diagnosed the old-tab `unrecognized_keys` error for full-writer metadata. Current shared source/build accepts `model`, `promptVersion`, `quality` and `warnings`; a fresh signed-in tab opened the existing ready run successfully with 13 proposals and 15 checked fields. No new Gemini request or credential change was needed. The original user tab/input was left untouched; a working Review tab is open.
- [x] Tailoring GET/start/cancel client parsing now maps invalid responses to a clear refresh message instead of raw Zod JSON, while retaining strict validation. Regression tests cover current metadata, historical defaults and malformed/private-detail exclusion.
- [x] Fresh resume MFE checks: 52 tests passed, build/typecheck and lint passed; whitespace checks passed. Backend/database contracts and scoring were unchanged. Reload older tabs after shared-contract changes; no automatic refresh that would lose unsaved input.

## Release validation — 2026-10-14

- [x] Fresh pre-publication checks passed: 90 resume-service tests, 13 tailoring tests, 23 restricted disposable-database tests, 52 resume MFE tests and 6 gateway tests, totaling 184. MFE build/typecheck/lint, gateway build and service lint passed. Earlier shared-types/service builds and live Gemini/browser/PDF checks remain recorded above.
- [x] Staged review preserves historical docs as archives, keeps the product README focused and excludes private .env/.local and check_resumes inputs. Pattern scanning of all staged text files found no provider keys, GitHub tokens, private keys, JWTs or personal email addresses. This bounded scan is not a general security audit.

## Guided confirmed experience — 2026-10-15

- [x] User approved optional experience collection, explicit fact confirmation and fuller tailoring. Kept Gemini 3.8 Flash, paid configuration, current score weights and native pnpm development. Main was not changed or published during this task.
- [x] Connected local JD preflight, five optional questions per visible work/project entry, an original-text worksheet, grouped confirmation and explicit Confirm facts and tailor. Typed answers are not sent to Gemini before confirmation. Unsent answers stay only in the dialog; submitted answers restore with the owned run.
- [x] Tailor-v3 binds up to 30 confirmed answers/16,000 characters to the saved version and exact visible entry. Checks reject duplicate/hidden/foreign targets, contact-bearing answers and mismatched fingerprints. Opaque provider scopes keep entries separate, including IDs containing separators. Professional assertions remain user-confirmed evidence, not verified credentials.
- [x] Confirmed context can expand descriptions into supported bullets; missing summaries, entry tools and confirmed skills are separate selectable additions. Other source detail, hidden content, dates, contacts and master profile remain intact. Deterministic grounding, independent semantic review, bounded correction, stored proposals, atomic copy/audit and idempotent Apply remain in place. Historical v1/v2 runs remain readable.
- [x] Fresh final checks: 90 service tests, 19 tailoring tests, 24 restricted disposable-database tests, 54 resume MFE tests and 6 gateway tests: **193 passed**. Shared-types/service builds, resume MFE build/typecheck and shared-types/service/MFE lint passed. No new SDK, service, table, migration or runtime grants.
- [x] Live paid-provider synthetic trial: five confirmed answers expanded a five-word project source into 85 professional words, with a summary and skills proposals. Independent fact/coverage review passed without correction. This is one targeted trial, not broad role calibration.
- [x] Signed-in native browser: imported a fictional short resume with an empty project description, supplied five answers, confirmed them and received four proposals. Rejected the entry-tools proposal, saved the other three in a named independent copy, reloaded and downloaded a valid 47,043-byte one-page A4 PDF. Original remained version 1 with its original content. This fixture's local JD score went from 37 to 100 with all proposals; it does not establish employer ATS equivalence or a universal score guarantee.
- [x] Worksheet/confirmation checked visually in light/dark and at 390×844. All five mobile fields were reachable; dialog scroll width equaled its 356px content width and footer actions stayed visible. Stage changes restore focus/scroll position. Temporary viewport and isolated preview files were removed; no authentication bypass or production demo route remains.
- [ ] Broad role/career-length calibration, complete assistive-technology/reduced-motion coverage, reviewed master-profile import, long/export parity and commercial usage limits remain follow-on work. Full-page length depends on actual evidence; no generated experience or inflated score is promised.

Two clearly named synthetic QA resumes remain locally for inspection. No real resume/contact fixture or credential was sent in these tests or added to Git. The saved QA copy is open in the in-app browser. See [manual verification](../docs/full-resume-tailoring.md#manual-checklist).

## Public cold-visit loading — 2026-10-15

- [x] Reproduced the blank first screen after a scoped site-data reset with HTTP cache bypassed. Empty HTML root and successive federation downloads delayed visible React feedback; compression was already active.
- [x] Added a static accessible loading screen in shell HTML and output-graph core preloads. Lazy remotes, Tiptap and SSR remain excluded. Production build, TypeScript, shell lint, all 18 shell tests and generated preload-target checks passed. A slow-JavaScript static fixture reached sign-in.
- [x] Applied only the corresponding entry HTML to the existing public VM image, preserving deployed JavaScript and unrelated organization tailoring work. Retained rollback image. The app container ID/start/restart count/health were unchanged; final local/public health and expected HTML checksum passed. A transient 502 occurred during web replacement.
- [x] Repeated the scoped cold test: visible content painted at 1.624 seconds; startup JavaScript/CSS downloads completed in 10.004 seconds versus 20.312 seconds before. Sign-in rendered with no failed startup asset response. Cache bypass was reset. This is one connection's before/after measurement, not a signed-in editor/load benchmark or global latency guarantee.

[Evidence and rollback](../docs/cold-start-loading.md). Source remains uncommitted on feature; no Git remote was pushed. A later complete cloud rebuild must include this shell fix to preserve the deployed behavior.

## Resume-system first screen — 2026-10-15

- [x] Replaced the plain first screen with an original inline resume/AI blueprint, a coordinated scan/pulse and indeterminate loading strip. Preserved the existing palette, themes and real workspace-loading copy. The design requests no image/font/dependency/provider resource; the full production entry compresses to about 4.7 KiB.
- [x] Kept the screen through session/federation loading and empty redirects, with immediate ready/error handoff, hidden-tab pause, reduced motion, listener/timer cleanup and a reload link after 15 seconds. Later navigation does not restore this first-load screen. No artificial delay, percentage or fictional AI-processing status.
- [x] Fresh checks passed: 22 shell tests, TypeScript, lint and final production build with all 16 core preload targets preserved. Slow-JavaScript preview reached sign-in; narrow/short and light/dark layouts were checked. Actual Chrome reduced-motion emulation stopped all four animated elements. Temporary viewport and preview tabs were cleaned up.
- [x] Deployed only the HTML update to the existing web image with rollback preserved. VM-local/public health and the public HTML checksum passed. App container ID/start/restart count/health were unchanged. Live browser showed the new screen followed by Google sign-in; the loader and root interaction/accessibility restrictions were removed correctly.

[Design, evidence and current rollback](../docs/cold-start-loading.md#resume-system-loading-design--2026-10-15). Current image is forge-studio-web:loader-20261015. This was not a new startup-latency benchmark. Unrelated organization tailoring work, application services, private data, settings and Git remotes were preserved. Source remains uncommitted on feature; no push was requested.

## Personal showcase CI/CD — 2026-10-15

- User selected personal private nishank23/ResumeForge as the deployment source, overriding organization-only publication for this deployment task. Primary remains on feature; its existing index and unrelated changes were preserved. No other worktree was switched or modified.
- Published only the cloud-release candidate plus the already-live loader/preloads on codex/github-deploy, commit 0203d9028172062e034735e2da73e7f2a30065f7, from personal main df3b866. Draft [personal PR #2](https://github.com/nishank23/ResumeForge/pull/2) is attached to this chat.
- Implemented GitHub-hosted amd64 checks/builds and isolated integration, short-lived federation/IAP transfer, serialized VM deployment, checksum/platform/disk/schema preflight, existing restore-verified backup, health gates and previous app/web image rollback. Existing private Compose/provider configuration and database/credential volumes stay on the VM. Schema/bootstrap changes stop for a reviewed migration release.
- Fresh proof: actionlint 1.7.12, Bash syntax and 12 mocked deployment tests plus four loader tests passed. Real [GitHub verify job](https://github.com/nishank23/ResumeForge/actions/runs/38733626141/job/116417272558) succeeded in 5m 10s, including checks, Linux amd64 image builds and isolated production integration. Production deployment was skipped. No real provider calls or production credentials entered that CI run.
- Public health passed at 12:22:16Z. Live HTML SHA-256 remained 7fa9dcda635c411e7951593b72e48a46eb1a41bce0f95cd448110cf5a373edb9. Live VM/app were not changed during CI preparation.
- Activation remains pending review of the new VM-scoped deployment identity, numeric repository ID, Actions variables and first IAP/systemd deployment. Real-VM rollback is not tested by the mocked suite or isolated CI. The current deployment restarts the app; historical VM startup was about 105 seconds. See [CI/CD operations](../docs/ci-cd.md).

Local image-check limitation: an earlier emulated build had already snapshotted the initial checksum-test shim and failed because Debian slim lacks shasum. The published candidate uses the corrected Node checksum fixture; its complete GitHub Linux check/build/integration run passed. No final local image rebuild was repeated after that green CI result.

## Shorter tailoring intake and vendor assessment — 2026-10-15

- [x] Reduced new intake from five questions to three optional prompts per selected visible work/project entry: personal contribution/problem context, actual tools and real result/extra detail. Users can leave all answers blank and continue using saved facts. Earlier context/detail answers remain editable in a collapsed disclosure and retain labels in confirmation; server fact kinds, version binding, confirmation and provider privacy rules are unchanged.
- [x] Live browser testing found a saved-run navigation defect: repeated state hydration returned the dialog to Export during a new JD preflight. Saved-result navigation now initializes once per run, including locally completed saves. Rechecking the JD after a saved run remained in the worksheet during the regression check.
- [x] Fresh checks passed: 90 service tests, 19 tailoring tests, 24 restricted disposable-database tests, 55 resume MFE tests and 6 gateway tests, totaling **194**. Resume MFE build/TypeScript and lint passed after the final navigation fix. Existing assertions cover facts, ownership, stale/replay behavior, reviewed copy save and PDF; the added regression preserves earlier answer kinds. No service/model/weight/schema/grant change.
- [x] One compressed-PDF upload test timed out at eight seconds while several suites were running. The isolated upload suite then passed all five tests in about 2.5 seconds; the complete service rerun passed all 90 tests in about 6.3 seconds. The cause is not proven. Import reliability under load remains a release check; these passes do not establish bulk-import capacity.
- [x] Signed-in native browser: restored all five earlier synthetic answers and verified their confirmation labels; reduced them to three answers; tested the blank-answer saved-facts path; then explicitly confirmed the three fictional answers. Live Gemini 3.8 Flash returned four reviewed proposals, a supported summary and three project bullets. The same local JD rubric moved from 28 to 88 with all proposals; the unsupported Kubernetes requirement was not inserted into candidate prose/skills. Two professional prose fields went from zero saved description/summary words to 60 proposed words. No new copy was saved during this check; the owned ready proposal remains available for review, and the source remains version 1.
- [x] Narrow review checked at 390×844: dialog width/scroll width were both 356px, body width/scroll width both 320px, with 2,269px of reachable scroll content and visible Save action. Viewport override was reset. Full light/assistive-technology/reduced-motion and long-resume checks were not repeated in this task.
- [x] Assessed the vendor proposal against schema, workers, vector scope and audit ingestion. VendorCandidate, ClientSubmission, bench matching, blind/branded exports and client share links remain unbuilt. Existing vendor/workspace types and bounded workers are reusable; current vectors are one-owned-resume retrieval and personal audit ingestion rejects shared workspaces. Payload hashes handle conflicting retries, not a tamper-evident log chain. The [proposed vendor sequence](../PLAN.md#proposed-vendor-extension) activates none of these features.
- [ ] Before expanding beyond the personal slice, verify/fix import field mapping (the existing synthetic import stored its project sentence in technologies), calibrate against multiple roles/career lengths and check long PDF text/pagination fidelity. Then repair shared roles/contact/output permissions before bench CRUD and ranking. Current tests and one live synthetic trial are not commercial readiness or an employer ATS guarantee.

Questionnaire/navigation changes remain uncommitted on feature. Deployment work and private configuration/data were preserved. The current contract and [manual checklist](../docs/full-resume-tailoring.md#manual-checklist) reflect the shorter flow.

## Personal automated deployment activated — 2026-10-15

- [x] Applied the user's approved deployment exception to personal private `nishank23/ResumeForge`. Merged personal PR #2 and the narrow test-fixture repair PR #3. The primary checkout remains `feature`; its index, unrelated product changes and other worktrees were preserved.
- [x] Configured keyless federation for exact private repository ID `1417241992`, owner ID `80453652`, `main`, the deployment workflow and push/manual events. Verified VM-only OS Admin Login, port-22 IAP access, the three-permission lookup role and zero user-managed service-account keys. No public IPv4, registry, bucket or larger VM was added.
- [x] First automatic [deployment run 38737963254](https://github.com/nishank23/ResumeForge/actions/runs/38737963254) passed at 13:09:13 UTC from `0fa056f81751045660f54885bed7088409cf5a3d`. Checks/builds/isolated production integration, federation, IAP transfer, systemd execution, restore-verified private backup and local/public health gates passed. The installed release is `0fa056f81751045660f54885bed7088409cf5a3d-38737963254-1`.
- [x] Before/after database snapshots matched: same database container/start time and credential/data volumes, 51 users, 43 resumes and 122 versions. Private provider/Compose checksums matched. Previous app/web images remain available for rollback. Production data and configuration were not replaced.
- [x] Public and VM HTML matched SHA-256 `1f4e886d88f703290cfda86acf6a4b6e64dca6ff47ce8b34e70bf41fd61d68d8`, with the resume/AI loader and 16 core preloads. Fresh live browser visit reached Google sign-in. Signed-in production editing/PDF was not repeated; the workflow's isolated production integration passed.
- [x] Revoked the temporary human Google CLI login after verification. Its expiring SSH key was already absent from OS Login; task-created local SSH files were removed. Existing GitHub login, application provider configuration and private data remain intact.
- [ ] Real-VM failure/rollback has not been fault-injected. The 12 mocked deployment cases cover rollback and preflight failures; they do not establish production failure recovery. Releases restart the app, and no zero-downtime claim is made. Images/private backups are retained without automatic pruning; review disk before frequent releases.

The initial merged-main run failed before deployment because checksum/backup mocks raced with the Docker mock over shared JSON state. PR #3 confined that state to the Docker mock, after which PR verification and the complete automatic release passed. Operational details and retained recovery images are in [CI/CD operations](../docs/ci-cd.md). Personal main includes the verified operations guide in documentation-only commit `b72e2c575fb73534bcc134a7ef317cd7797b46dd` (`[skip ci]`); no additional release ran. Public API health returned HTTP 200 again at 17:38:18 UTC. Unrelated organization tailoring changes remain uncommitted on `feature` and were not deployed.

## Faster adaptive tailoring and full local verification — 2026-10-16

- [x] Resumed only after deployment released checkout ownership. Product work remains on `feature`; deployment files, services, credentials and private data were preserved. No commit, push or deployment was requested.
- [x] Intake now selects at most three relevant optional questions across the resume and shows one at a time. Local saved-entry/JD-term checks omit already stated tools/outcomes and prioritize related thin entries. Back, Skip, early saved-facts continuation, editing/removal and manual extra details preserve exact entry targets and historical answer kinds. Detailed sources can skip intake entirely. This is a local heuristic, not semantic proof or a score change.
- [x] Initial Gemini 3.8 Flash writing uses low thinking. Independent fact/coverage review and bounded correction retain medium thinking, existing output/time limits and all grounding checks. A controlled fictional trial measured 14.405s writing + 6.420s review before, versus 3.985s + 8.952s after. This single-fixture comparison is not an end-to-end latency guarantee or broad quality calibration.
- [x] Real stage progress replaces the full fact ledger during processing. Stage changes remount the decorative spinner so its visible caption tracks the accessible label. Copied app progress text is rejected as an answer in the UI and server projection without making historical stored runs unreadable. The previous-copy footer action appears only on Export, keeping a new interview focused.
- [x] Live testing reproduced a near-expiry authorization failure: the original request had only about 15 seconds of its grant left. The browser now refreshes its existing grant before queue submission. Concurrent submissions share that refresh. Refresh failure, logout and identity changes prevent submission; worker expiry/ownership checks are unchanged. The subsequent live synthetic run started with 300 seconds, completed both stages and saved successfully. No access period or permission was expanded.
- [x] Final workspace gates passed: `pnpm check` (34 tasks), `pnpm build` (15 tasks) and `pnpm test` (28 tasks, 297 reported test executions). Turbo reused unchanged task results; modified shared/MFE tasks executed. Tailoring's separate 21 tests passed. Disposable native database suites passed: migrations 14, runtime roles 12, profile 106, audit 22, vectors 6 and editor persistence 24. Initial sandbox HTTP/DB denials passed after authorized loopback access. An early concurrent test run read old service output before its build completed; sequential validation passed. These failures were not hidden as green results.
- [x] Signed-in local browser: uploaded/reviewed/saved a fictional resume, checked exactly one input and the global three-question cap, Back preservation, Skip removal, added-answer editing, saved-facts continuation and explicit confirmation. Live Gemini checked eight fields, rewrote four and returned five selectable proposals. Rejected the Summary proposal and saved four selections into `Adaptive tailoring QA - reviewed`. Source stayed version 1; reloading the copy retained the accepted changes and original Summary. Local JD score was 55 before and 80 after; unsupported Kubernetes stayed absent.
- [x] Browser PDF download produced a valid 49,637-byte, one-page A4 file. Extracted text retained expected roles/education/PostgreSQL, preserved the rejected Summary and excluded Kubernetes. Rendered page was inspected for clipping/overlap and readable spacing. This is one short synthetic document, not long-resume export parity.
- [x] Light/dark and 390×844 interaction checked visually. Mobile body/client widths were 390/390 and dialog widths 356/356, with one textarea and reachable footer actions. Tab from the input reached Skip question in view; question changes restored heading focus. Original dark theme and normal viewport were restored. A stale in-app browser tab stopped accepting input after repeated shared-package rebuilds; a fresh tab restored working navigation and final UI checks. No product fix is inferred from that browser-control recovery.
- [x] Library search/sort, targeted delete confirmation, deletion and Undo delete were checked using only the new synthetic copy. The copy was restored and controls reset. Existing real resumes were not edited or deleted. Profile navigation loaded its professional form; the template picker opened above the editor with all three styles and closed without applying changes. Four native frontend endpoints and the documented gateway `/api/v1/health` returned HTTP 200.
- [ ] Remaining findings: the synthetic import merged a second undated project heading into the preceding project's bullets, and the generated draft repeated some facts across descriptions and retained achievements. These are content-quality follow-ups, not fixed by faster intake. Broad role calibration, long/multipage exports and full assistive-technology/reduced-motion browser coverage remain release checks. No perfect employer ATS score is promised.

The native app remains at http://localhost:3000. Synthetic source/copy records remain local for manual testing. [Updated manual checklist](../docs/full-resume-tailoring.md#manual-checklist).

## Published baseline and tailoring quality — 2026-10-16

- [x] Committed the adaptive intake, confirmed experience, session-grant refresh and startup UI as `f95e3aa1428430a8d9966a91cb89de060e84ef5d`. Pushed explicitly to `organization/feature` in resuming-v2/ResumeForge and verified matching local/remote tracking SHA. Main was not merged. Personal deployment workflows/scripts and their ownership notes remain separate and preserved.
- [x] Reproduced three parser regressions before fixing them: merged undated projects, project prose stored as technologies, and degree-first institution/degree reversal. Added conservative heading recognition with adjacent bullet/stack evidence, excluded action sentences from stack metadata, and mapped explicit degree-first pairs. Existing dated/company-first/wrapped-line tests still pass. Saved imports are not modified automatically.
- [x] Provider projection now labels standalone achievements and carries their opaque IDs through correction. The writer keeps new description details separate from saved achievements. Deterministic checks reject newly repeated normalized sentences/lines while preserving C++/C#/percentage distinctions; independent review uses its completeness verdict for semantic repetition. Checks consider saved siblings because users can reject other proposals. Empty descriptions may stay empty; original content is never deleted to hide duplication. Summary synthesis is intentionally exempt.
- [x] Fresh service build/lint passed. All 93 service tests and 24 restricted disposable-database editor tests passed. The final separate tailoring suite passed 26 tests, covering repeated prose, independently selectable additions, empty unchanged descriptions, technical-token distinctions and existing fact/privacy/lifecycle guards. Red regression runs failed as expected before the patch; one early run overlapped a pending build and read old output, then passed after sequential build completion.
- [x] Three live paid Gemini 3.8 Flash trials used fictional backend, data and frontend resumes/JDs. All retained both imported projects and missing Kubernetes/Spark/Angular as gaps. Backend completed without correction in 10.751s; data used one correction in 77.485s; frontend used one correction in 42.781s and retained two original fields after review. The same local JD scores stayed 75/83/75 because changed wording added no missing qualification. These times cover drafting/review/rendering in one local trial each, not a latency promise or broad calibration. No real resume/contact input was sent.
- [x] Native signed-in browser imported `forge-quality-import-qa`, verified two distinct project entries and corrected education, confirmed one optional answer containing existing and new work details, reviewed three proposals, then saved `Quality check - reviewed`. The description added only the new validation/filter work; existing endpoints/documentation stayed standalone once. Local JD score moved from 63 to 88; Kubernetes remained missing. The owned source stayed version 1. Downloaded a 48,984-byte, one-page A4 saved-copy PDF and checked both project titles, education and nonduplicated original work facts in extracted text. No existing real resume was edited or deleted.
- [x] Each role trial produced a valid selectable one-page PDF. The existing long-export regression generated two nonblank A4 pages with all 100 fact markers retained and text inside page bounds. Rendered first/last pages and a tailored PDF were inspected for overlap/clipping. No PDF rendering code or score weights changed. Desktop preview was checked; mobile/theme/assistive-technology checks from the earlier task were not repeated for this backend-only patch.
- [ ] Remaining release scope: broader real-layout/role/career-length calibration, semantic duplication edge cases, complex multi-entry PDF parity and assistive-technology coverage. Repetition detection and reviewer judgments are fallible; no perfect employer ATS score is promised. Contact/shared-role repair remains a prerequisite for the vendor phase.

The parser/prose-quality changes were local and uncommitted when the 2026-10-16 task finished. Their publication follow-up is recorded below. Native development remains at http://localhost:3000. The synthetic source and reviewed copy remain available for manual inspection; private provider configuration, deployment work and real user records were preserved.

## Quality fixes publication — 2026-10-18

- [x] Reviewed the completed resume import and tailoring-quality changes against the current `feature` checkout and organization remote. The changes separate undated projects, keep action sentences out of technology metadata, map degree-first education, distinguish standalone achievements in AI input, and reject newly repeated entry prose while preserving original facts and independent proposal selection.
- [x] Included the related parser/tailoring regressions, editing contract, full-tailoring manual checklist and implementation audit. Existing saved imports are not automatically reparsed. No new feature, provider, dependency, migration, permission or score-weight change was added during publication.
- [x] Fresh checks passed on 2026-10-18: resume-service TypeScript build, lint, 93 service tests and 26 separate tailoring tests. Database, live paid-provider and signed-in browser checks above remain dated 2026-10-16 evidence; they were not repeated for this unchanged-code publication.
- [x] Publication scope is the product changes on `organization/feature` in `resuming-v2/ResumeForge`. Main merge/deployment were not requested. Separate personal deployment workflows/scripts and their documentation remain preserved outside this organization changeset. Private `.env`, `.local` and real resume files remain excluded.

## Complete personal repository transfer — 2026-10-20

- [x] Transferred the complete organization `feature` history (`c1b7982197fa5bcaccc8d7d01fe6cecc8b727215`) into private personal `nishank23/ResumeForge` through [PR #4](https://github.com/nishank23/ResumeForge/pull/4). Merge commit `a2881dfcace096f23729bb0db7cd1b1f2ffac74b` includes that source commit as an ancestor. Organization remote branches were not changed or deleted.
- [x] Canonical independent local clone is `/Users/nishankbansal/Downloads/ResumeForge`, branch `main`, with only personal `origin`. Preserved the cloud runtime, static loader/preloads, exact-origin federation, keyless CI/CD and guarded backup/update logic. Product source merged without conflicts; active checkout instructions now authorize personal development and release.
- [x] Fresh verification passed: 15 workspace builds, 34 lint/typecheck/dependency tasks, 329 unit tests, 24 disposable restricted-database editor/tailoring cases and 24 deployment/configuration/task orchestration cases (377 local tests total). The standard resume-service test includes all 26 tailoring regressions. PR and main Linux amd64 CI also passed the isolated cloud-image integration, including queue/review, foreign-owner denial, idempotent independent-copy save, unchanged source and PDF with mocked providers.
- [x] [Production run 39399489007](https://github.com/nishank23/ResumeForge/actions/runs/39399489007) succeeded at 09:35:12 UTC. Installed release: `a2881dfcace096f23729bb0db7cd1b1f2ffac74b-39399489007-1`. The private cloud backup passed restoration verification before the update. Schema/migrations/bootstrap/runtime grants are unchanged; database and credential volumes were preserved.
- [x] Applied the user's later local `.env` update separately from the code release. Only changed production-supported `GEMINI_API_KEY` was synchronized to root-owned mode `0600` `/etc/resumeforge/provider.env`. Existing OAuth and paid mode remained unchanged. The actual backend key matched the approved local value; app image, database container/start time, web container and other provider settings were unchanged. Local-only settings and the removed unused `OPENCODE_API_KEY` were not uploaded. Exact provider-secret scans found no values in 470 tracked files. No secrets entered Git, GitHub variables/artifacts, build arguments or frontend assets.
- [x] Fresh signed-in live smoke test used a clearly labeled synthetic resume only. Updated Gemini key completed writing, independent review and bounded correction (four stages). Review returned one selectable summary proposal and retained one original field after fact/coverage checks. Selection off/on updated the preview. Saved `Personal release QA - tailored` as an independent version-1 copy, reloaded it and downloaded a valid 15,502-byte one-page A4 PDF. Original stayed version 1 with its original summary and entries. JD score was 83 before/after; no score gain is claimed. Existing real resumes were not submitted to the provider test.
- [x] Local PostgreSQL handoff used a restore-tested private dump and a cold cluster copy to the canonical checkout. Before/restore/after counts matched: 2 users, 37 resumes, 59 versions and 2 profiles. Native PostgreSQL runs from the new `.local/postgres`, independent of the removed source repository.
- [x] Retired `/Users/nishankbansal/Downloads/ResumeBuilderv2`, `/Users/nishankbansal/.codex/worktrees/frontend/ResumeBuilderv2`, `/Users/nishankbansal/Downloads/backend` and the old cloud-deploy checkout. Managed cloud worktree was archived first. All paths are absent. Verified Git bundles, tracked patches, untracked archives, per-checkout private files and manual-check inputs remain in ignored, private `.local/migration-20261020`; native data/settings also remain usable in the canonical checkout. No private symlinks point into retired paths.
- [x] Removed this task's temporary OS Login SSH key, local SSH material, remote helper and transfer payload. The user's pre-existing global Google CLI login was preserved. A root-only prior-provider backup remains on the VM for rollback; it contains secrets and must stay private.
- Limitations observed today: degree-first pipe-delimited education required correction during mandatory import review. During the secret-only app restart, audit-worker initialization failed transiently and app readiness flapped; no OOM event was observed. Automatic restoration recovered the prior configuration, then a bounded 420-second operator grace allowed retry to become healthy with the new key. No resource size, Compose health policy or CI deadline was changed. Deployment still restarts the app; real-VM failure/rollback has not been fault-injected. Historical concurrency limits still apply.

## Resume UX and UI improvements — 2026-10-20

- [x] Implemented the user's approved interaction design on personal branch `ux-ui-improvment`. Existing Sora/DM Sans, light/dark tokens and shared Performative Button/Prompt/BeforeAfter/status/dialog/menu adapters remain in use. No dependency upgrades, backend model/scoring/schema, secret or VM changes.
- [x] Direct Tailor for a job actions in the library/editor; three visible Job/Review/Ready phases; optional collapsed JD-relevant questions and explicit inline fact confirmation; full original/suggested wording and individual rejection; one copy-save/PDF action with retry that never repeats Apply or generation. Queued work resumes, cancellation remains explicit and stale/expired requests stay blocked.
- [x] Feedback leads with three existing prioritized checks, concrete actions and short explanations. Full reasons/checks, dismissal and scores remain available. Missing experience/skills opens the appropriate editor. Save & download binds to the returned revision; Save & tailor waits for updated callbacks and stops on conflicts, newer edits or a newly opened edit dialog. Late save responses cannot replace a different resume in the owner state.
- [x] Full-page unsaved import review with explicit confirmation/discard. Narrow editing reflows at readable sizes; Preview retains A4 layout. Display-only typography never changes saved appearance. Selected-content controls no longer cover resume text. Mobile feedback uses one scrolling surface and persistent primary actions.
- [x] Full workspace verification passed: 15 build tasks, 34 lint/typecheck/dependency tasks and 331 unit tests across 13 packages. Changed tasks ran freshly; unchanged tasks used valid Turbo cache. Actual-component browser checks passed 68 assertions at 1440, 768 and 390px, including light/dark, fact confirmation, source/version preservation, conflicts, edits/dialogs during save, empty/stale/expired results, resumable work, cancellation, copy/PDF retry, import confirmation and direct library entry.
- [x] Browser fixtures use real React/shared/Performative components with isolated synthetic API responses. No real resume, production data or paid-provider request was used. They do not prove live provider behavior or real database/PDF execution. Existing API/domain/cloud integration checks retain that scope. [UI contract and repeat commands](../docs/ux-ui-improvements.md).
- Publication targets the personal feature branch and review PR. Production remains on the existing main release until merge/deployment. Assess Linux cloud-image integration in that PR's current CI checks. Private screenshots and value-free reports remain ignored under `.local/ux-ui-improvment`.

## Tailoring layout corrections — 2026-10-20

- [x] Reproduced the user's screenshots: text actions inherited 44px icon sizing, generic span rules circled the phase labels, and shared modal scrolling pushed the resume below the fold.
- [x] Fixed text action sizing and scoped square sizing to icon controls. Replaced the legacy progress decoration with compact descriptive phases. Desktop shows the resume beside both job input and review from the first screen; panes scroll independently and actions remain fixed. Narrow viewports retain a persistent controls/Preview switch in every phase.
- [x] Review now presents one complete suggestion at a time with shared Previous/Next/Select controls. Choices persist across navigation and Apply still receives all selected IDs. Existing stale/expiry, fact-confirmation, source preservation, queue/cancel and PDF-retry guards remain. Expired requests show their restart action beside the warning. No backend, provider, database or deployment settings changed.
- [x] Fresh affected-frontend build, lint, typecheck and all 61 unit tests passed. The expanded actual-component browser suite passed 89 assertions, including long-title action geometry at 1366/1024/768/390px, source preview during input, fixed preview while scrolling controls, fixed save actions and multi-suggestion choice preservation. Screenshot review covered dark/light and phone/tablet preview switching. Browser fixtures use synthetic API responses with no paid AI calls or production writes.
- Existing PR remains on `ux-ui-improvment`; this correction is not a production deployment. Current GitHub checks provide Linux cloud-image integration evidence for the pushed head.

## Focused resume builder — 2026-10-21

- [x] Responded to the user's feedback that simultaneous section navigation, document controls and feedback were confusing. The initial view now contains the resume without either sidebar. Write, Improve and Design select one task; Manage sections opens structural controls on demand. Existing shared components, themes and printable document layout remain.
- [x] Improvement feedback shows one prioritized action at a time with Previous/Next, while All checks, complete reasons, scores and dismiss/restore remain available. Scoped edits return to feedback. Save status is beside the title; Preview has one Back to writing action. Switching tools preserves unsaved edits.
- [x] Reviewed LoopCV's public CV-builder page and official Teal/Resume.io help documentation. Their signed-in products were not tested. Reference evidence and design rationale are in [UX improvements](../docs/ux-ui-improvements.md).
- [x] Fresh affected frontend build (including TypeScript), lint and 61 unit tests passed. Actual-component browser checks passed 120 assertions with synthetic API fixtures: empty initial panel, task exclusivity, one-at-a-time feedback, previous/next order, focus restoration, scoped-edit return, unsaved-content preservation, exact preview and all existing tailoring/version/conflict/import/PDF-retry cases. Screenshots inspected at 1440, 768 and 390px, including light mode. No production writes or paid AI requests were used.
- [x] Existing local database and native application restarted. Frontend localhost:3000 and gateway /api/v1/health both returned HTTP 200. The synthetic preview remains at 127.0.0.1:5173/__resume-ux. These are local checks, not a production release or usability study.
- Changes stay on ux-ui-improvment. No merge, deployment, provider-setting or secret changes were made.

## Relevant details in builder and tailoring — 2026-10-22

- [x] Consolidated builder tools and Preview into one toolbar. Removed repeated writing instructions, title pencil, saved-version label and paper caption. More retains title/contact editing, section management, undo/redo and theme actions. Explicit click/keyboard selection reveals Edit details and AI improvement; move/hide/delete remain in a labeled menu. Hover no longer selects or reveals controls.
- [x] Tailoring starts with the JD prompt without repeated headings. Extra-experience questions appear only after a usable JD; optional questions and AI scope remain collapsed. Added facts still require explicit confirmation. Review leads with one proposed change; Compare with original contains complete original/suggested text, rationale and evidence. Copy name and job-fit details share one collapsed disclosure. Warnings/errors/stale blocks and save/PDF actions stay visible.
- [x] Fresh affected frontend build including TypeScript, lint and 61 unit tests passed. Final actual-component browser run passed 139 assertions at desktop/tablet/phone sizes, including intentional selection, secondary menu actions and Undo, conditional extra facts, comparison access, hidden-name persistence, per-change selection, stale/conflict/source guards and PDF retry. Dark/light screenshots were inspected. Tests use synthetic APIs and no paid Gemini calls or production writes.
- [x] Existing native local app and database restarted; frontend and gateway health returned HTTP 200. Signed-in local library and an existing Alex Example QA resume opened successfully in the full app, showing the new toolbar and Saved state. No saved document was edited during that spot check. Initial Vite optimizer messages did not block the verified library/editor load.
- Changes remain on ux-ui-improvment for PR review. No release merge or production deployment is included. First-time-user task completion remains unmeasured.

## Resume score and restored hover AI — 2026-10-22

- [x] Applied the user's correction: general readiness renders a compact Resume score and recheck control instead of priority cards, All checks, rule lists and category breakdowns. Job fit remains a separate tab with its existing JD flow. Underlying checks, scoring weights, version identity and service contracts are unchanged. Unsaved preview, stale score, loading/error/retry and recheck guards remain.
- [x] Restored the original 150ms hover selection and cancellation behavior. Hovering Summary or a supported experience/project target reveals Improve with AI again; click and keyboard selection still work. Opening the existing scoped AI dialog does not itself submit a provider request. Contact/header targets remain manual-only.
- [x] Fresh affected frontend build including TypeScript, lint and 61 unit tests passed. The updated actual-component browser suite passed 139 assertions with synthetic APIs, including visible unchanged score, absent check lists, job-fit switching, manual recheck without resume revision changes, unsaved-score blocking, hover-triggered scoped AI review, secondary actions/Undo and all existing tailoring/version/PDF paths. Desktop and phone score screenshots were inspected.
- [x] In the signed-in local app, a refreshed existing Alex Example QA resume showed Resume score 71/100 with no check lists. No source resume edit or paid AI request was performed. Existing browser tabs may need a reload to pick up the current federation bundle.
- Changes remain on ux-ui-improvment and PR #5. No release merge or production deployment is included.
