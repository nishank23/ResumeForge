import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";

const script = fileURLToPath(new URL("../deploy-remote.sh", import.meta.url));
const release = `${"b".repeat(40)}-456-2`;
const unit = `resumeforge-deploy-${release}`;
// Fake gcloud: each remote command takes the next scripted reply for its kind.
const fake = `#!/usr/bin/env node
const fs = require('node:fs');
const command = process.argv.find((a) => a.startsWith('--command=')).slice(10);
const kind = command.includes('systemd-run') ? 'start' : command.includes('systemctl show') ? 'poll'
  : command.includes('journalctl') ? 'log' : 'cleanup';
fs.appendFileSync(process.env.CALLS, JSON.stringify([kind, command]) + '\\n');
const plan = JSON.parse(fs.readFileSync(process.env.PLAN, 'utf8'));
const reply = (plan[kind] ?? []).shift() ?? { code: 0, out: '' };
fs.writeFileSync(process.env.PLAN, JSON.stringify(plan));
process.stderr.write('WARNING: tunnel noise\\n');
if (reply.out) process.stdout.write(reply.out + '\\n');
process.exitCode = reply.code ?? 0;
`;
const show = (active, sub, code = 0, load = "loaded") => ({
  code: 0,
  out: `LoadState=${load}\nActiveState=${active}\nSubState=${sub}\nExecMainStatus=${String(code)}`,
});

function trial(plan, id = release, env = {}) {
  const root = mkdtempSync(join(tmpdir(), "forge-remote-test-"));
  try {
    writeFileSync(join(root, "gcloud"), fake, { mode: 0o755 });
    writeFileSync(join(root, "plan.json"), JSON.stringify(plan));
    writeFileSync(join(root, "calls"), "");
    const result = spawnSync("bash", [script, id], {
      encoding: "utf8",
      env: {
        PATH: `${root}:${process.env.PATH}`,
        PLAN: join(root, "plan.json"),
        CALLS: join(root, "calls"),
        DEPLOY_POLL_SECONDS: "0",
        DEPLOY_MAX_MISSED_POLLS: "2",
        ...env,
      },
    });
    const calls = readFileSync(join(root, "calls"), "utf8")
      .trim()
      .split("\n")
      .filter(Boolean)
      .map((line) => JSON.parse(line));
    return { ...result, calls, kinds: calls.map(([kind]) => kind) };
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

test("a dropped SSH poll does not stop or fail a deployment that succeeds", () => {
  const run = trial({
    poll: [
      { code: 255 },
      show("active", "running"),
      { code: 255 },
      show("active", "exited", 0),
    ],
    log: [{ code: 0, out: "Release healthy." }],
  });
  assert.equal(run.status, 0, run.stderr);
  assert.deepEqual(run.kinds, [
    "start",
    "poll",
    "poll",
    "poll",
    "poll",
    "log",
    "cleanup",
  ]);
  const start = run.calls[0][1];
  assert.match(
    start,
    new RegExp(`systemd-run --unit=${unit} --property=RemainAfterExit=yes `),
  );
  // Output goes to the VM journal, never back through the SSH session.
  assert.doesNotMatch(start, /--pipe|--wait|--collect/);
  assert.match(run.stdout, /Release healthy\./);
  assert.match(run.calls.at(-1)[1], /reset-failed/);
});

test("a failed deployment reports its exit status after printing the log", () => {
  const run = trial({
    poll: [show("failed", "failed", 1)],
    log: [
      { code: 255 },
      {
        code: 0,
        out: "Release failed; restoring the previous app and web images.",
      },
    ],
  });
  assert.equal(run.status, 1);
  assert.match(run.stdout, /restoring the previous/);
  assert.match(run.stderr, /Deployment failed with status 1\./);
  // One refused session is retried before giving up on the log.
  assert.deepEqual(run.kinds, ["start", "poll", "log", "log", "cleanup"]);
});

test("an unconfirmed start still follows a unit that did start", () => {
  const run = trial({
    start: [{ code: 255 }],
    poll: [show("active", "exited", 0)],
  });
  assert.equal(run.status, 0, run.stderr);
  assert.match(run.stderr, /did not confirm/);
});

test("a missing unit, lost contact or deadline fails without stopping the VM unit", () => {
  const missing = trial({
    start: [{ code: 255 }],
    poll: [show("inactive", "dead", 0, "not-found")],
  });
  assert.equal(missing.status, 1);
  assert.match(missing.stderr, /was not found/);
  const lost = trial({ poll: [{ code: 255 }, { code: 255 }, { code: 255 }] });
  assert.equal(lost.status, 1);
  assert.match(lost.stderr, /may still be running/);
  const slow = trial({ poll: [show("active", "running")] }, release, {
    DEPLOY_DEADLINE_SECONDS: "-1",
  });
  assert.equal(slow.status, 1);
  assert.match(slow.stderr, /was not stopped/);
  for (const run of [missing, lost, slow])
    assert.ok(!run.kinds.includes("cleanup"));
});

test("only a well-formed release id reaches the VM", () => {
  const run = trial({}, "x'; reboot #");
  assert.equal(run.status, 2);
  assert.deepEqual(run.kinds, []);
});
