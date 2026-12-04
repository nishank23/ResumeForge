import test from "node:test";
import assert from "node:assert/strict";
import mammoth from "mammoth";
import { renderResumeDocx } from "../dist/resume-docx-template.js";
import { renderSavedResumeDocx } from "../dist/pdf.js";
import { readabilityContent } from "../dist/readability-content.js";
import { exportDraft } from "./fixtures/export-draft.mjs";

async function extract(bytes) {
  const buffer = Buffer.from(bytes);
  assert.equal(buffer.subarray(0, 4).toString("binary"), "PK\u0003\u0004");
  const { value: text } = await mammoth.extractRawText({ buffer });
  const { value: html } = await mammoth.convertToHtml({ buffer });
  return { text, html };
}
/** Every expected visible fragment is present, and projection groups keep their reading order. */
function assertReadingOrder(draft, text) {
  let cursor = 0;
  for (const group of Object.values(
    Object.groupBy(readabilityContent(draft), (block) => block.group),
  )) {
    const positions = group.map((block) => {
      // Section headings are uppercased in both exports; compare case-insensitively.
      const at = text
        .toLocaleLowerCase()
        .indexOf(block.text.replaceAll("\n", "").toLocaleLowerCase(), cursor);
      assert.ok(at >= 0, `missing or out of order: ${block.text}`);
      return at;
    });
    cursor = Math.min(...positions);
  }
}

test("DOCX from the saved document keeps every visible fact in reading order, links and emphasis; excludes hidden and empty sections", async () => {
  const draft = exportDraft();
  const { text, html } = await extract(await renderSavedResumeDocx(draft));
  assertReadingOrder(draft, text);
  for (const fact of [
    "Zoë García",
    "synthetic@example.invalid",
    "Feb 2024 – Apr 2026",
    "Technologies / tools used: TypeScript, PostgreSQL",
    "Languages: Spanish - Native",
  ])
    assert.ok(text.includes(fact), fact);
  for (const excluded of ["HIDDEN", "EDUCATION", "PROJECTS"])
    assert.ok(!text.includes(excluded), excluded);
  assert.match(
    html,
    /<a href="https:\/\/example\.invalid\/portfolio">Website<\/a>/,
  );
  assert.match(html, /<strong>Supported summary fact\.<\/strong>/);
});

test("nested lists, hard breaks, long content and non-Latin text survive; nothing is dropped", async () => {
  const draft = exportDraft();
  draft.header.firstName = "Zoë 東京 🦄";
  draft.sections[0].summary = {
    type: "doc",
    content: [
      {
        type: "bulletList",
        content: [
          {
            type: "listItem",
            content: [
              {
                type: "paragraph",
                content: [{ type: "text", text: "Outer item" }],
              },
              {
                type: "bulletList",
                content: [
                  {
                    type: "listItem",
                    content: [
                      {
                        type: "paragraph",
                        content: [{ type: "text", text: "Inner item" }],
                      },
                    ],
                  },
                ],
              },
            ],
          },
        ],
      },
      {
        type: "paragraph",
        content: [
          { type: "text", text: "Line one" },
          { type: "hardBreak" },
          { type: "text", text: "Line two" },
        ],
      },
    ],
  };
  draft.sections[1].entries[0].bullets = Array.from(
    { length: 100 },
    (_, i) => ({
      id: `long-${i}`,
      text: `Fact ${i}: Supported long wording with C++, C# and 35% kept verbatim.`,
      hidden: false,
    }),
  );
  const { text, html } = await extract(await renderResumeDocx(draft));
  assertReadingOrder(draft, text);
  assert.ok(text.includes("Zoë 東京 🦄"));
  assert.ok(text.indexOf("Outer item") < text.indexOf("Inner item"));
  assert.match(html, /<li>Outer item<ul><li>Inner item<\/li><\/ul><\/li>/);
  for (let i = 0; i < 100; i++)
    assert.ok(text.includes(`Fact ${i}:`), `fact ${i}`);
  assert.ok(text.includes("C++, C# and 35% kept verbatim."));
});

test("XML-invalid control characters are removed without corrupting the file; limits and unsafe links fail visibly", async () => {
  const control = exportDraft();
  control.header.headline = "Engineer\u0007 | Data systems";
  const { text } = await extract(await renderResumeDocx(control));
  assert.ok(text.includes("Engineer | Data systems"));

  const large = exportDraft();
  large.sections[1].entries[0].bullets = Array.from(
    { length: 100 },
    (_, i) => ({
      id: `big-${i}`,
      text: "x".repeat(2000),
      hidden: false,
    }),
  );
  await assert.rejects(renderResumeDocx(large), /export_too_large/);

  const unsafe = exportDraft();
  unsafe.header.links[0].url = "file:///private/secret";
  await assert.rejects(renderResumeDocx(unsafe));
});
