import test from "node:test";
import assert from "node:assert/strict";
import { jdTerms, readJdText } from "../dist/index.js";

test("JD terms keep only the required ones when the JD labels any", () => {
  const jd =
    "Backend Engineer\nRequirements:\n- Python and PostgreSQL\nNice to have: Kubernetes";
  assert.deepEqual(
    readJdText(jd).keywords.map((k) => [k.name, k.required]),
    [
      ["Python", true],
      ["PostgreSQL", true],
      ["Kubernetes", false],
    ],
  );
  assert.deepEqual(jdTerms(jd), ["Python", "PostgreSQL"]);
});

test("JD terms fall back to every catalog term, with aliases and word boundaries", () => {
  assert.deepEqual(
    jdTerms("Build JavaScript services on Postgres. Kubernetes is preferred."),
    ["JavaScript", "PostgreSQL", "Kubernetes"],
  );
  assert.deepEqual(
    jdTerms("Answer customer tickets and keep help articles current."),
    [],
  );
});
