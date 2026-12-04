/* Run against actual source components with synthetic APIs; no production credentials or AI calls. */
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL, fileURLToPath } from "node:url";
import { serveResumeUx } from "./serve.mjs";
const index = process.argv.indexOf("--browser-helper");
if (index < 0 || !process.argv[index + 1])
  throw new Error(
    "Pass --browser-helper /absolute/path/to/design-taste-frontend/scripts/lib/cdp.mjs",
  );
const { Browser } = await import(
  pathToFileURL(resolve(process.argv[index + 1])).href
);
const out = resolve(
  fileURLToPath(
    new URL("../../../../.local/ux-ui-improvment/", import.meta.url),
  ),
);
mkdirSync(out, { recursive: true });
const fixtureFile = resolve(out, "synthetic-import.txt");
writeFileSync(
  fixtureFile,
  "Morgan Example\nBackend developer building Python APIs.\nSynthetic browser fixture only.",
);
const { server, url } = await serveResumeUx();
const browser = await Browser.launch();
const results = [];
let lastPage;
const wait = async (page, expression) => {
  for (let n = 0; n < 120; n++) {
    if (await page.eval(expression)) return;
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error("UI did not settle: " + expression);
};
const check = async (page, name, expression, argument) => {
  const result = await page.eval(expression, argument);
  assert.ok(result, name);
  results.push(name);
};
const click = async (page, text) => {
  const expr = `(()=>{const scope=[...document.querySelectorAll('[role=dialog]')].at(-1)??document;const button=[...scope.querySelectorAll('button')].find(el=>el.textContent.trim()===${JSON.stringify(text)}&&el.getClientRects().length);return button&&!button.disabled})()`;
  await wait(page, expr);
  await page.eval((value) => {
    const scope =
      [...document.querySelectorAll("[role=dialog]")].at(-1) ?? document;
    const button = [...scope.querySelectorAll("button")].find(
      (el) => el.textContent.trim() === value && el.getClientRects().length,
    );
    if (!button) throw new Error("Missing visible button: " + value);
    button.click();
  }, text);
};
const fill = async (page, selector, value) => {
  await page.eval(
    ({ selector, value }) => {
      const el = document.querySelector(selector);
      if (!el) throw new Error("Missing field: " + selector);
      const setter = Object.getOwnPropertyDescriptor(
        el.tagName === "TEXTAREA"
          ? HTMLTextAreaElement.prototype
          : HTMLInputElement.prototype,
        "value",
      ).set;
      setter.call(el, value);
      el.dispatchEvent(new Event("input", { bubbles: true }));
    },
    { selector, value },
  );
  await page.eval("new Promise(requestAnimationFrame)");
};
const editSummary = async (page, text) => {
  await wait(
    page,
    () =>
      !!document.querySelector(
        '[aria-label="Professional summary on resume page"]',
      ),
  );
  await page.eval(() => {
    const el = document.querySelector(
      '[aria-label="Professional summary on resume page"]',
    );
    if (!el) throw new Error("Missing editable summary");
    el.focus();
    const range = document.createRange();
    range.selectNodeContents(el);
    getSelection().removeAllRanges();
    getSelection().addRange(range);
  });
  await page.send("Input.insertText", { text });
  await page.eval("document.activeElement.blur()");
  await page.eval("new Promise(requestAnimationFrame)");
};
const open = async (query = "", width = 1440, height = 1000) => {
  const page = await browser.newPage({
    width,
    height,
    mobile: width < 600,
    reducedMotion: !query.includes("motion=on"),
  });
  lastPage = page;
  await page.goto(url + query, { settleMs: 350 });
  await wait(
    page,
    '!!window.__resumeUx && !!document.querySelector(".rf-ux-workspace, [role=dialog], .rf-resume-library, .rf-auth, .rf-page")',
  );
  return page;
};
// Editing/motion scenarios explicitly choose Write; default Improve is verified separately.
const openWriting = async (...args) => {
  const page = await open(...args);
  if (await page.eval('!!document.querySelector("[data-editor-write]")'))
    await click(page, "Write");
  return page;
};
const events = (name) =>
  `window.__resumeUx.events.filter(e=>e.name===${JSON.stringify(name)})`;
try {
  for (const [width, height] of [
    [1440, 800],
    [768, 1024],
    [390, 844],
  ]) {
    const page = await open("", width, height);
    await wait(
      page,
      '!!document.querySelector(".rf-ats-jd-input") && !document.querySelector(".rf-request-feedback")',
    );
    await check(page, `${width}: Improve opens with no-JD readability`, () => {
      const active = document.querySelector(
        '.rf-rail-tabs button[aria-pressed="true"]',
      );
      const card = document.querySelector(".rf-readability-intro");
      const jd = document.querySelector(".rf-readability-panel > button");
      const r = card.getBoundingClientRect();
      return (
        active.textContent.trim() === "Improve" &&
        card.textContent.includes("No job description needed") &&
        document
          .getElementById("rf-improve-tab-readability")
          .getAttribute("aria-selected") === "true" &&
        !document.getElementById("rf-improve-readability").hidden &&
        r.top >= 0 &&
        r.bottom <= innerHeight &&
        r.bottom <= jd.getBoundingClientRect().top &&
        getComputedStyle(document.querySelector(".rf-editor-tool-panel"))
          .display !== "none"
      );
    });
    await check(
      page,
      `${width}: initial view never starts PDF work or a paid request`,
      'window.__resumeUx.events.every(e=>e.name!=="atsRun") && !document.querySelector(".rf-ats-result") && document.querySelector(".rf-ats-job-context").textContent.includes("Tailor for this job")',
    );
    await check(
      page,
      `${width}: readability action fits without first-screen scrolling`,
      () => {
        const card = document
          .querySelector(".rf-readability-intro")
          .getBoundingClientRect();
        const tailor = [
          ...document.querySelectorAll(".rf-readability-panel button"),
        ]
          .find((b) => b.textContent.trim() === "Check readability")
          .getBoundingClientRect();
        return card.top >= 0 && tailor.bottom <= innerHeight;
      },
    );
    await page.screenshot({
      path: resolve(out, `improve-default-${width}.jpg`),
      quality: 88,
    });
    await click(page, "Write");
    await wait(page, '!!document.querySelector(".rf-paper-stage")');
    await check(
      page,
      `${width}: editor fits viewport`,
      "document.documentElement.scrollWidth<=innerWidth",
    );
    await check(
      page,
      `${width}: writing starts without sidebars or feedback`,
      '!document.querySelector(".rf-editor-tool-panel, .rf-section-navigation, .rf-priority-check")',
    );
    await check(
      page,
      `${width}: only three task choices`,
      '[...document.querySelectorAll(".rf-rail-tabs button")].map(b=>b.textContent.trim()).join(",")==="Write,Improve,Design"',
    );
    await check(
      page,
      `${width}: initial toolbar never overlays document`,
      '!document.querySelector(".rf-floating-actions")',
    );
    const hoverPoint = await page.eval(() => {
      const r = document
        .querySelector('[aria-label="Professional summary on resume page"]')
        .getBoundingClientRect();
      return { x: r.left + 20, y: r.top + 10 };
    });
    await page.send("Input.dispatchMouseEvent", {
      type: "mouseMoved",
      ...hoverPoint,
    });
    await wait(
      page,
      '!!document.querySelector(".rf-floating-actions .rf-ai-entry-action")',
    );
    await check(
      page,
      `${width}: hover actions float beside the summary without shifting paper`,
      () => {
        const toolbar = document.querySelector(
          '[aria-label="Selected content actions"]',
        );
        const region = document
          .querySelector('[aria-label="Professional summary on resume page"]')
          .closest("[data-editor-section]");
        const r = toolbar.getBoundingClientRect(),
          target = region.getBoundingClientRect();
        return (
          toolbar.parentElement.classList.contains("rf-document-container") &&
          getComputedStyle(toolbar).position === "absolute" &&
          Math.abs(r.top - target.bottom - 6) < 2 &&
          r.left >= 0 &&
          r.right <= innerWidth &&
          !!toolbar.querySelector(".rf-ai-entry-action")
        );
      },
    );
    await check(
      page,
      `${width}: floating action labels fit their buttons`,
      () =>
        [...document.querySelectorAll(".rf-floating-actions button")].every(
          (button) => button.scrollWidth <= button.clientWidth + 1,
        ),
    );
    if (width < 481) {
      await check(
        page,
        "phone: AI label and utility icons use two complete rows",
        () => {
          const ai = document
            .querySelector(".rf-ai-entry-action")
            .getBoundingClientRect();
          const icons = [
            ...document.querySelectorAll(
              ".rf-floating-actions .rf-selection-icon",
            ),
          ].map((button) => button.getBoundingClientRect());
          return (
            icons.length === 5 &&
            icons.every(
              (r) => r.top >= ai.bottom && Math.abs(r.top - icons[0].top) < 1,
            )
          );
        },
      );
    }
    await page.eval(() =>
      document
        .querySelector("[data-editor-entry]")
        .dispatchEvent(new MouseEvent("mouseover", { bubbles: true })),
    );
    await wait(
      page,
      '!!document.querySelector("[data-editor-entry].is-selected")',
    );
    await check(page, `${width}: hover toolbar follows the work entry`, () => {
      const toolbar = document
        .querySelector(".rf-floating-actions")
        .getBoundingClientRect();
      const entry = document
        .querySelector("[data-editor-entry].is-selected")
        .getBoundingClientRect();
      return (
        Math.abs(toolbar.top - entry.bottom - 6) < 2 &&
        !!document.querySelector(".rf-floating-actions .rf-ai-entry-action")
      );
    });
    if (width < 901) {
      await check(
        page,
        `${width}: tailoring stays in reach`,
        '(()=>{const r=document.querySelector(".rf-direct-tailor").getBoundingClientRect();return r.top>=0&&r.bottom<=innerHeight})()',
      );
    }
    if (width <= 768) {
      await wait(
        page,
        () =>
          !!document.querySelector(
            '[aria-label="Professional summary on resume page"]',
          ),
      );
      await check(
        page,
        `${width}: editing text remains readable`,
        () =>
          Number.parseFloat(
            getComputedStyle(
              document.querySelector(
                '[aria-label="Professional summary on resume page"]',
              ),
            ).fontSize,
          ) >= 16,
      );
    }
    await page.screenshot({
      path: resolve(out, `editor-${width}.jpg`),
      quality: 88,
    });
    await click(page, "Improve");
    await click(page, "Job fit");
    await wait(
      page,
      '!!document.querySelector(".rf-ats-job-fit") && !!document.querySelector(".rf-ats-jd-input")',
    );
    await wait(
      page,
      `${events("request")}.some(e=>e.path.endsWith("/ats-assessment")&&e.method==="GET")`,
    );
    await check(
      page,
      `${width}: no ATS score or paid call without a job`,
      '!document.querySelector(".rf-ats-result, .rf-compact-score, .rf-ats-modes, .rf-assessment-feedback") && window.__resumeUx.events.every(e=>e.name!=="atsRun")',
    );
    await fill(
      page,
      ".rf-ats-jd-input",
      "Backend Engineer: build Python APIs and PostgreSQL data services. Investigate failed requests. Kubernetes is preferred.",
    );
    await check(
      page,
      `${width}: pasting JD never calls AI`,
      `${events("atsRun")}.length===0`,
    );
    await click(page, "Check job fit");
    await wait(page, '!!document.querySelector(".rf-ats-result")');
    await check(
      page,
      `${width}: one consented version-bound evidence request`,
      `${events("atsRun")}.length===1 && ${events("atsRun")}[0].consent===true && ${events("atsRun")}[0].expectedVersion===1 && window.__resumeUx.version===1`,
    );
    await check(
      page,
      `${width}: result is requirement coverage not legacy fixed checks`,
      'document.querySelector(".rf-ats-result").textContent.includes("50") && document.querySelector(".rf-ats-result").textContent.includes("1 of 2 required") && !document.querySelector(".rf-readiness-components, .rf-priority-check")',
    );
    await check(
      page,
      `${width}: improvement guidance is visible before evidence disclosure`,
      () => {
        const steps = document.querySelector(".rf-ats-next-steps");
        const items = [...steps.querySelectorAll("li")];
        return (
          items[0].textContent.includes("Investigate failed requests") &&
          items[0].textContent.includes("Required") &&
          items[1].textContent.includes("Kubernetes") &&
          steps.textContent.includes("Add only experience you actually have") &&
          !document.querySelector(".rf-ats-result details").open
        );
      },
    );
    await page.eval(
      () => (document.querySelector(".rf-ats-result details").open = true),
    );
    await check(
      page,
      `${width}: exact requirement evidence stays available`,
      'document.querySelector(".rf-ats-result").textContent.includes("Built Python APIs for invoice review.") && document.querySelector(".rf-ats-result").textContent.includes("Uncertain") && document.querySelector(".rf-ats-result").textContent.includes("Missing evidence")',
    );
    await page.eval(
      () => (document.querySelector(".rf-ats-result details").open = false),
    );
    await page.screenshot({
      path: resolve(out, `improve-${width}.jpg`),
      quality: 88,
    });
    if (width < 901) {
      await check(
        page,
        `${width}: feedback has one scrolling surface`,
        'getComputedStyle(document.querySelector(".rf-paper-stage")).display==="none" && getComputedStyle(document.querySelector(".rf-editor-tool-panel")).maxHeight==="none"',
      );
      await page.screenshot({
        path: resolve(out, `feedback-${width}.jpg`),
        quality: 88,
      });
    }
    await click(page, "Write");
    await click(page, "Design");
    await check(
      page,
      `${width}: design replaces feedback`,
      '!!document.querySelector(".rf-design-tools") && !document.querySelector(".rf-assessment-feedback") && document.querySelectorAll(".rf-editor-tool-panel").length===1',
    );
    await click(page, "Write");
    await page.eval(() =>
      document.querySelector('[aria-label="Edit actions"]').click(),
    );
    await click(page, "Manage sections");
    await check(
      page,
      `${width}: section controls only appear when requested`,
      '!!document.querySelector(".rf-content-tools") && !document.querySelector(".rf-design-tools")',
    );
    await page.eval(() =>
      document
        .querySelector('[aria-label="Close tools and return to resume"]')
        .click(),
    );
    await page.eval("new Promise(requestAnimationFrame)");
    await check(
      page,
      `${width}: closing tools restores writing and keyboard focus`,
      '!document.querySelector(".rf-editor-tool-panel") && document.activeElement.hasAttribute("data-editor-write")',
    );
    await click(page, "Preview");
    await check(
      page,
      `${width}: preview is read only`,
      () =>
        document.querySelector(".rf-paper-stage").dataset.editorMode ===
          "preview" &&
        !document.querySelector('.rf-paper-stage [contenteditable="true"]'),
    );
    await click(page, "Back to writing");
    await click(page, "Tailor for a job");
    await wait(page, '!!document.querySelector(".rf-tailoring-job")');
    await check(
      page,
      `${width}: only three tailoring phases`,
      'document.querySelectorAll(".rf-tailoring-stages button").length===3',
    );
    await check(
      page,
      `${width}: one visible generation action`,
      '[...document.querySelectorAll("button")].filter(b=>b.textContent.trim()==="Tailor my resume"&&b.getClientRects().length).length===1',
    );
    await check(
      page,
      `${width}: phase labels have no circular text containers`,
      () =>
        [
          ...document.querySelectorAll(".rf-tailoring-stages button span"),
        ].every((el) => getComputedStyle(el).borderRadius !== "50%"),
    );
    await check(
      page,
      `${width}: dialog body does not scroll as a whole`,
      () => {
        const el = document.querySelector(".rf-ai-dialog-body");
        return el.scrollHeight <= el.clientHeight + 1;
      },
    );
    if (width > 1000) {
      await check(
        page,
        `${width}: source resume visible beside job input`,
        () => {
          const preview = document
            .querySelector(".rf-tailoring-preview")
            .getBoundingClientRect();
          const input = document
            .querySelector(".rf-tailoring-job")
            .getBoundingClientRect();
          return (
            preview.top < 220 &&
            preview.left >= input.right &&
            preview.bottom <= innerHeight
          );
        },
      );
    } else {
      await click(page, "Preview");
      await check(
        page,
        `${width}: job input can switch to source resume`,
        () =>
          getComputedStyle(document.querySelector(".rf-tailoring-controls"))
            .display === "none" &&
          document.querySelector(".rf-tailoring-preview").getClientRects()
            .length > 0,
      );
      await click(page, "Job details");
    }
    await page.screenshot({
      path: resolve(out, `tailor-job-${width}.jpg`),
      quality: 88,
    });
    await check(
      page,
      `${width}: optional experience waits for a job description`,
      '!document.querySelector(".rf-tailoring-optional")',
    );
    await fill(
      page,
      '[aria-label="Target job description"]',
      "Backend Engineer: build Python APIs and PostgreSQL services; write automated tests using pytest.",
    );
    await check(
      page,
      `${width}: extra experience becomes available after job input`,
      '!!document.querySelector(".rf-tailoring-optional") && !document.querySelector(".rf-tailoring-optional").open',
    );
    await click(page, "Tailor my resume");
    await wait(page, '!!document.querySelector(".rf-tailoring-review")');
    await check(
      page,
      `${width}: review starts with proposed wording and collapsed details`,
      '!!document.querySelector(".rf-suggestion-text") && !document.querySelector(".rf-ai-change details").open && !document.querySelector(".rf-tailoring-copy-options").open',
    );
    await page.eval(
      () => (document.querySelector(".rf-ai-change details").open = true),
    );
    await check(
      page,
      `${width}: original comparison remains available`,
      'document.querySelector(".rf-text-comparison").textContent.includes("Backend developer building Python APIs and SQL data services.")',
    );
    await page.eval(
      () => (document.querySelector(".rf-ai-change details").open = false),
    );

    await check(
      page,
      `${width}: saved facts do not require empty confirmation`,
      events("start") +
        ".length===1 && " +
        events("start") +
        "[0].facts.length===0",
    );
    await check(
      page,
      `${width}: review fits viewport`,
      "document.documentElement.scrollWidth<=innerWidth",
    );
    await check(page, `${width}: save action stays on screen`, () => {
      const rect = document
        .querySelector(".rf-ai-dialog-footer button:last-child")
        .getBoundingClientRect();
      return rect.top >= 0 && rect.bottom <= innerHeight;
    });
    if (width > 1000) {
      await check(
        page,
        `${width}: resume stays visible while reviewing lower details`,
        () => {
          const preview = document.querySelector(".rf-tailoring-preview");
          const top = preview.getBoundingClientRect().top;
          document.querySelector(".rf-tailoring-copy-options").open = true;
          const panel = document.querySelector(".rf-tailoring-controls");
          panel.scrollTop = panel.scrollHeight;
          return (
            (panel.scrollHeight <= panel.clientHeight || panel.scrollTop > 0) &&
            Math.abs(preview.getBoundingClientRect().top - top) < 1 &&
            preview.getBoundingClientRect().top < 220
          );
        },
      );
      await page.eval(() => {
        document.querySelector(".rf-tailoring-copy-options").open = false;
        document.querySelector(".rf-tailoring-controls").scrollTop = 0;
      });
    }
    await page.screenshot({
      path: resolve(out, `tailor-review-${width}.jpg`),
      quality: 88,
    });
    await page.eval(
      'document.querySelector(".rf-tailoring-proposal input[type=checkbox]").click()',
    );
    await check(
      page,
      `${width}: rejected change restores exact source`,
      'document.querySelector(".rf-tailoring-preview").textContent.includes("Backend developer building Python APIs and SQL data services.")',
    );
    if (width < 1001) {
      await click(page, "Preview");
      await check(
        page,
        `${width}: preview replaces changes`,
        'getComputedStyle(document.querySelector(".rf-tailoring-changes")).display==="none"',
      );
      await click(page, "Changes");
    }
    await page.eval(
      () => (document.querySelector(".rf-tailoring-copy-options").open = true),
    );
    await fill(
      page,
      ".rf-tailoring-title input",
      "Backend Engineer application",
    );
    await page.eval(
      () => (document.querySelector(".rf-tailoring-copy-options").open = false),
    );
    await page.eval("window.__resumeUx.pdfFails=true");
    await click(page, "Save copy & download PDF");
    await wait(page, '!!document.querySelector(".rf-tailoring-ready")');
    await check(
      page,
      `${width}: copy retained after PDF error`,
      events("apply") +
        '.length===1 && document.querySelector(".rf-tailoring-ready").textContent.includes("already saved")',
    );
    await check(
      page,
      `${width}: collapsed copy name still reaches save`,
      `${events("apply")}[0].title==="Backend Engineer application"`,
    );
    await page.eval("window.__resumeUx.pdfFails=false");
    await click(page, "Download PDF");
    await wait(page, events("copyPdf") + ".length===2");
    await check(
      page,
      `${width}: PDF retry does not duplicate copy`,
      events("apply") + ".length===1",
    );
    await check(
      page,
      `${width}: source unchanged by reviewed copy`,
      'window.__resumeUx.latest.sections.find(s=>s.kind==="summary").summary.content[0].content[0].text==="Backend developer building Python APIs and SQL data services."',
    );
    await check(
      page,
      `${width}: no component runtime errors`,
      JSON.stringify(page.consoleErrors.length === 0),
    );
    await page.close();
  }
  let page = await openWriting();
  await page.eval(async () => {
    const summary = document.querySelector(
      '[aria-label="Professional summary on resume page"]',
    );
    summary.dispatchEvent(new MouseEvent("mouseover", { bubbles: true }));
    await new Promise((resolve) => setTimeout(resolve, 250));
  });
  await check(
    page,
    "hover restores Improve with AI for the summary",
    'document.querySelector(".rf-floating-actions .rf-ai-entry-action")?.getClientRects().length > 0',
  );
  await page.eval(() => document.querySelector(".rf-ai-entry-action").click());
  await wait(page, '!!document.querySelector("[role=dialog]")');
  await check(
    page,
    "hover action opens the original scoped AI review",
    () =>
      document
        .querySelector("[role=dialog]")
        .textContent.includes("Improve summary") &&
      document
        .querySelector(".rf-ai-original")
        .textContent.includes(
          "Backend developer building Python APIs and SQL data services.",
        ),
  );
  await check(
    page,
    "hover and opening AI review do not run whole-resume tailoring",
    `${events("start")}.length===0`,
  );
  await click(page, "Cancel");
  await page.eval(() =>
    document
      .querySelector('[aria-label="Professional summary on resume page"]')
      .click(),
  );
  await wait(page, '!!document.querySelector(".rf-floating-actions")');
  await check(
    page,
    "selected content leads with editing and hides secondary actions",
    () =>
      !!document.querySelector("[data-selection-edit]") &&
      !document.querySelector('.rf-floating-actions [role="menu"]'),
  );
  await check(
    page,
    "selected actions expose icons with accessible names and no utility text",
    () => {
      const labels = [
        "Edit selected content",
        "Move selected content up",
        "Move selected content down",
        "Delete selected content",
      ];
      return labels.every((label) => {
        const button = document.querySelector(
          `.rf-floating-actions button[aria-label="${label}"]`,
        );
        return (
          button &&
          button.querySelector("svg") &&
          button.textContent.trim() === "" &&
          !!button.title
        );
      });
    },
  );
  await page.eval(() =>
    document
      .querySelector('.rf-floating-actions [aria-label="Hide from resume"]')
      .click(),
  );
  await check(page, "hidden content action remains connected", () =>
    document
      .querySelector('[aria-label="Professional summary on resume page"]')
      .closest(".rf-paper-selectable")
      .classList.contains("is-hidden"),
  );
  await page.eval(() =>
    document.querySelector('[aria-label="Edit actions"]').click(),
  );
  await click(page, "Undo");
  await check(
    page,
    "undo restores hidden content",
    () =>
      !document
        .querySelector('[aria-label="Professional summary on resume page"]')
        .closest(".rf-paper-selectable")
        .classList.contains("is-hidden"),
  );
  await page.close();
  for (const width of [1440, 768, 390]) {
    page = await openWriting("", width, 1000);
    await page.eval(() =>
      document
        .querySelector("[data-skills-dialog]")
        .dispatchEvent(new MouseEvent("mouseover", { bubbles: true })),
    );
    await wait(
      page,
      '!!document.querySelector("[data-skills-dialog].is-selected") && !!document.querySelector(".rf-floating-actions [data-selection-edit]")',
    );
    await check(
      page,
      `${width}: Skills hover has edit and section movement icons without unsupported AI`,
      () => {
        const actions = document.querySelector(".rf-floating-actions");
        const r = actions.getBoundingClientRect(),
          skills = document
            .querySelector("[data-skills-dialog]")
            .getBoundingClientRect();
        return (
          !!actions.querySelector('[aria-label="Edit selected content"]') &&
          !!actions.querySelector('[aria-label="Move selected content up"]') &&
          !actions.querySelector(".rf-ai-entry-action") &&
          Math.abs(r.top - skills.bottom - 6) < 2 &&
          r.left >= 0 &&
          r.right <= innerWidth
        );
      },
    );
    await page.eval(() =>
      document
        .querySelector(".rf-floating-actions [data-selection-edit]")
        .click(),
    );
    await wait(page, '!!document.querySelector("[role=dialog]")');
    await check(
      page,
      `${width}: Skills hover edit opens its existing complete form`,
      () =>
        document.querySelector("[role=dialog]").textContent.includes("Skills"),
    );
    await click(page, "Cancel");
    await page.eval(() =>
      document
        .querySelector("[data-skills-dialog]")
        .dispatchEvent(new MouseEvent("mouseover", { bubbles: true })),
    );
    await wait(
      page,
      () =>
        !!document.querySelector(
          '.rf-floating-actions [aria-label="Move selected content up"]',
        ),
    );
    await page.eval(() =>
      document
        .querySelector(
          '.rf-floating-actions [aria-label="Move selected content up"]',
        )
        .click(),
    );
    await check(
      page,
      `${width}: section move icon reorders only the selected section`,
      () => {
        const rows = [...document.querySelectorAll("[data-editor-section]")];
        return (
          rows.findIndex((row) => row.hasAttribute("data-skills-dialog")) === 3
        );
      },
    );
    await page.eval(() =>
      document
        .querySelector(
          '.rf-floating-actions [aria-label="Move selected content down"]',
        )
        .click(),
    );
    await check(
      page,
      `${width}: section move down restores order`,
      () =>
        [...document.querySelectorAll("[data-editor-section]")].findIndex(
          (row) => row.hasAttribute("data-skills-dialog"),
        ) === 4,
    );
    await page.eval(() =>
      document
        .querySelector(
          '.rf-floating-actions [aria-label="Delete selected content"]',
        )
        .click(),
    );
    await wait(page, '!!document.querySelector("[role=alertdialog]")');
    await check(
      page,
      `${width}: delete icon keeps explicit confirmation`,
      () => !!document.querySelector("[data-skills-dialog]"),
    );
    await click(page, "Cancel");
    await page.close();
  }
  for (const [view, selector] of [
    ["auth", ".rf-auth"],
    ["profile", ".rf-page"],
    ["library", ".rf-resume-library"],
    ["editor", ".rf-ux-workspace"],
  ]) {
    page = await openWriting(`?view=${view}&motion=on`);
    await check(
      page,
      `${view}: ready page has a finite entrance`,
      (selector) => {
        const style = getComputedStyle(document.querySelector(selector));
        return (
          style.animationName.includes("rf-studio-arrive") &&
          parseFloat(style.animationDuration) > 0 &&
          parseFloat(style.animationDuration) < 1 &&
          style.animationIterationCount === "1"
        );
      },
      selector,
    );
    await check(
      page,
      `${view}: motion does not widen the viewport`,
      () => document.documentElement.scrollWidth <= innerWidth,
    );
    if (view === "editor") {
      await page.eval(() => {
        for (const animation of document
          .querySelector(".rf-paper-stage")
          .getAnimations())
          animation.finish();
      });
      await check(
        page,
        "paper entrance releases clipping for floating controls",
        () =>
          getComputedStyle(document.querySelector(".rf-paper-stage"))
            .clipPath === "none",
      );
      await page.eval(() =>
        document
          .querySelector('[aria-label="Professional summary on resume page"]')
          .dispatchEvent(new MouseEvent("mouseover", { bubbles: true })),
      );
      await wait(page, '!!document.querySelector(".rf-ai-sheen")');
      await check(
        page,
        "AI hover has a finite reveal and light sweep",
        () =>
          getComputedStyle(document.querySelector(".rf-floating-actions"))
            .animationName === "rf-context-arrive" &&
          getComputedStyle(document.querySelector(".rf-ai-sheen"))
            .animationName === "rf-ai-ink-sweep" &&
          getComputedStyle(document.querySelector(".rf-ai-sheen"))
            .animationIterationCount === "1",
      );
      await page.eval(() => {
        document.documentElement.dataset.reducedMotion = "true";
      });
      await check(
        page,
        "quiet motion immediately disables page, hover and AI sweep",
        () =>
          [
            ".rf-ux-workspace",
            ".rf-paper-stage",
            ".rf-floating-actions",
            ".rf-ai-sheen",
          ].every(
            (selector) =>
              getComputedStyle(document.querySelector(selector))
                .animationName === "none",
          ),
      );
      await page.eval(() => {
        document.documentElement.dataset.reducedMotion = "false";
      });
      await page.send("Emulation.setEmulatedMedia", {
        features: [{ name: "prefers-reduced-motion", value: "reduce" }],
      });
      await check(
        page,
        "OS reduced motion disables page, hover and AI sweep",
        () =>
          [
            ".rf-ux-workspace",
            ".rf-paper-stage",
            ".rf-floating-actions",
            ".rf-ai-sheen",
          ].every(
            (selector) =>
              getComputedStyle(document.querySelector(selector))
                .animationName === "none",
          ),
      );
      await page.send("Emulation.setEmulatedMedia", {
        media: "print",
        features: [{ name: "prefers-reduced-motion", value: "no-preference" }],
      });
      await check(
        page,
        "print excludes action toolbar and decorative motion",
        () =>
          getComputedStyle(document.querySelector(".rf-floating-actions"))
            .display === "none" &&
          getComputedStyle(document.querySelector(".rf-paper-stage"))
            .animationName === "none",
      );
    }
    await page.close();
  }
  page = await openWriting();

  await wait(page, '!!document.querySelector(".rf-paper-stage")');
  await editSummary(
    page,
    "Backend developer building Python APIs with PostgreSQL and automated pytest checks.",
  );
  await click(page, "Design");
  await click(page, "Improve");
  await click(page, "Job fit");
  await wait(page, '!!document.querySelector(".rf-ats-job-fit")');
  await check(
    page,
    "unsaved resume blocks job fit and shows no locally invented score",
    () =>
      !document.querySelector(".rf-ats-result") &&
      [...document.querySelectorAll(".rf-ats-job-fit button")].find(
        (button) => button.textContent.trim() === "Check job fit",
      ).disabled &&
      document
        .querySelector(".rf-ats-job-fit")
        .textContent.includes("Save changes"),
  );
  await click(page, "Write");
  await check(
    page,
    "changing tasks preserves unsaved resume edits",
    () =>
      document
        .querySelector('[aria-label="Professional summary on resume page"]')
        .textContent.includes("automated pytest checks") &&
      !!document.querySelector(".rf-explicit-save"),
  );
  await click(page, "Save & download");
  await wait(page, events("pdf") + ".length===1");
  await check(
    page,
    "save and PDF bind the new revision",
    events("saveComplete") +
      "[0].version===2 && " +
      events("pdf") +
      "[0].version===2",
  );
  await page.eval(() =>
    document.querySelector('[aria-label="Edit actions"]').click(),
  );
  await click(page, "Download Word (DOCX)");
  await wait(page, events("docx") + ".length===1");
  await check(
    page,
    "DOCX exports the same saved revision without another save",
    events("docx") +
      "[0].version===2 && " +
      events("saveComplete") +
      ".length===1",
  );
  await page.close();
  for (const [width, height] of [
    [1440, 800],
    [768, 1024],
    [390, 844],
  ]) {
    page = await openWriting("", width, height);
    await wait(page, '!!document.querySelector(".rf-save-download")');
    await page.eval(() =>
      document.querySelector('[aria-label="Edit actions"]').click(),
    );
    await check(
      page,
      `${width}: header actions stay on one row; Word export sits in an on-screen More menu`,
      () => {
        const actions = [
          ...document.querySelectorAll(".rf-editor-actions > button"),
        ]
          .filter((button) => button.getClientRects().length)
          .map((button) => button.getBoundingClientRect());
        const docx = [
          ...document.querySelectorAll("button, [role=menuitem]"),
        ].find((item) => item.textContent.trim() === "Download Word (DOCX)");
        const menu = document.querySelector(".rf-editor-actions [role=menu]");
        const menuRect = menu?.getBoundingClientRect();
        return (
          !!docx &&
          !!menuRect &&
          menuRect.left >= 0 &&
          menuRect.right <= innerWidth &&
          !document.querySelector(".rf-save-download-docx") &&
          actions.every((rect) => Math.abs(rect.top - actions[0].top) < 2) &&
          document.documentElement.scrollWidth <= innerWidth
        );
      },
    );
    await page.screenshot({
      path: resolve(out, `editor-export-actions-${width}.jpg`),
      quality: 88,
    });
    await page.close();
  }
  page = await openWriting();
  await editSummary(
    page,
    "Backend developer building Python API services with automated checks.",
  );
  await page.eval("window.__resumeUx.saveFails=true");
  await click(page, "Save & download");
  await wait(page, 'document.body.innerText.includes("newer version")');
  await check(
    page,
    "revision conflict never exports an old PDF",
    events("pdf") +
      '.length===0 && document.body.innerText.includes("Backend developer building Python API services with automated checks.")',
  );
  await page.close();
  page = await openWriting();
  await editSummary(
    page,
    "Backend developer building Python API services with automated checks.",
  );
  await click(page, "Save & tailor");
  await wait(page, '!!document.querySelector(".rf-tailoring-job")');
  await fill(
    page,
    '[aria-label="Target job description"]',
    "Backend Engineer: build Python APIs and PostgreSQL services; write automated tests using pytest.",
  );
  await click(page, "Tailor my resume");
  await wait(page, events("start") + ".length===1");
  await check(
    page,
    "save and tailor use updated callbacks",
    events("start") + "[0].version===2",
  );
  await page.close();
  page = await openWriting();
  await editSummary(page, "First edits to Python API summary before saving.");
  await page.eval("window.__resumeUx.delaySave=true");
  await click(page, "Save & tailor");
  await wait(page, "!!window.__resumeUx.resolveSave");
  await editSummary(
    page,
    "Newer edits made while the previous version is saving.",
  );
  await page.eval("window.__resumeUx.resolveSave()");
  await wait(
    page,
    'document.body.innerText.includes("draft changed while saving")',
  );
  await check(
    page,
    "edits made during save never enter a stale tailoring request",
    '!document.querySelector(".rf-tailoring-dialog") && ' +
      events("start") +
      ".length===0",
  );
  await page.close();
  page = await openWriting();
  await editSummary(
    page,
    "Python API summary with new testing details before saving.",
  );
  await page.eval("window.__resumeUx.delaySave=true");
  await click(page, "Save & tailor");
  await wait(page, "!!window.__resumeUx.resolveSave");
  await page.eval(() =>
    document.querySelector('[aria-label="Edit actions"]').click(),
  );
  await click(page, "Edit resume title and contact details");
  await wait(page, '!!document.querySelector("[role=dialog]")');
  await page.eval("window.__resumeUx.resolveSave()");
  await wait(page, events("saveComplete") + ".length===1");
  await page.eval("new Promise(requestAnimationFrame)");
  await check(
    page,
    "new edit dialog during save blocks automatic tailoring",
    '!document.querySelector(".rf-tailoring-dialog") && !!document.querySelector("[role=dialog]")',
  );
  await page.close();
  page = await openWriting("", 390, 844);
  await wait(
    page,
    () => !!document.querySelector(".rf-mobile-document .tiptap"),
  );
  await click(page, "Preview");
  await check(
    page,
    "phone preview retains A4 layout",
    '!!document.querySelector(".rf-page-zoom-surface") && !document.querySelector(".rf-mobile-document")',
  );
  await click(page, "Back to writing");
  await check(
    page,
    "phone editing never persists display typography",
    '!!document.querySelector(".rf-mobile-document") && window.__resumeUx.latest.appearance===undefined',
  );
  await page.close();
  page = await openWriting("?view=tailoring");
  await page.eval('document.querySelector(".rf-tailoring-optional").open=true');
  await wait(page, '!!document.querySelector("#experience-answer")');
  await fill(
    page,
    "#experience-answer",
    "Implemented server-side validation in Python for invalid invoices.",
  );
  await check(
    page,
    "additional facts block start until confirmed",
    'document.querySelector(".rf-ai-dialog-footer button:last-child").disabled',
  );
  await page.eval(
    'document.querySelector(".rf-experience-confirm input").click()',
  );
  await click(page, "Tailor my resume");
  await wait(page, events("start") + ".length===1");
  await check(
    page,
    "added facts retain explicit confirmation and original entry",
    events("start") +
      "[0].facts[0].confirmed===true && " +
      events("start") +
      '[0].facts[0].itemId==="backend-role"',
  );
  await page.close();
  for (const scenario of ["stale", "expired"]) {
    page = await openWriting("?view=tailoring&case=" + scenario);
    await wait(page, '!!document.querySelector(".rf-tailoring-review")');
    await check(
      page,
      scenario + " proposals cannot be saved",
      'document.querySelector(".rf-ai-dialog-footer button:last-child").disabled',
    );
    await page.close();
  }
  page = await openWriting("?view=tailoring");
  await page.eval("window.__resumeUx.preflightStale=true");
  await click(page, "Tailor my resume");
  await wait(page, 'document.body.innerText.includes("saved version changed")');
  await check(
    page,
    "stale preflight stops provider submission",
    events("start") + ".length===0",
  );
  await page.close();
  page = await openWriting("?view=tailoring");
  await page.eval("window.__resumeUx.providerFails=true");
  await click(page, "Tailor my resume");
  await wait(page, 'document.body.innerText.includes("Provider unavailable")');
  await check(
    page,
    "provider failure keeps original and creates no copy",
    events("apply") + ".length===0",
  );
  await page.eval("window.__resumeUx.providerFails=false");
  await click(page, "Tailor my resume");
  await wait(page, events("start") + ".length===2");
  await check(
    page,
    "start retry reuses its idempotency key",
    events("start") + "[0].id===" + events("start") + "[1].id",
  );
  await page.close();
  page = await openWriting("?case=queued");
  await click(page, "Tailor for a job");
  await wait(
    page,
    'document.body.innerText.includes("processing stages complete")',
  );
  await click(page, "Close and continue later");
  await wait(page, '!document.querySelector(".rf-tailoring-dialog")');
  await click(page, "Tailor for a job");
  await wait(
    page,
    'document.body.innerText.includes("processing stages complete")',
  );
  await check(
    page,
    "queued work resumes without another request",
    events("start") + ".length===0",
  );
  await click(page, "Cancel tailoring");
  await wait(page, 'document.body.innerText.includes("Tailoring cancelled")');
  await check(
    page,
    "cancellation preserves source and creates no copy",
    events("cancel") + ".length===1 && " + events("apply") + ".length===0",
  );
  await page.close();
  page = await openWriting("?view=tailoring&case=empty");
  await wait(
    page,
    'document.body.innerText.includes("No supported changes were needed")',
  );
  await check(
    page,
    "empty result still permits a separate copy",
    '!document.querySelector(".rf-ai-dialog-footer button:last-child").disabled',
  );
  await page.close();
  page = await openWriting("?view=tailoring&case=saved");
  await wait(page, '!!document.querySelector(".rf-tailoring-ready")');
  await click(page, "Download PDF");
  await wait(page, events("copyPdf") + ".length===1");
  await check(
    page,
    "reopened saved copy exports without another generation or Apply",
    events("start") + ".length===0 && " + events("apply") + ".length===0",
  );
  await page.close();
  for (const width of [1366, 1024, 768, 390]) {
    page = await openWriting("?view=library&long-title", width, 800);
    await wait(page, '!!document.querySelector(".rf-library-name")');
    await check(
      page,
      `${width}: library text actions contain their labels and no action overlaps another`,
      () => {
        const buttons = [
          ...document.querySelectorAll(".rf-library-row-actions button"),
        ];
        // Tailor fits its label; download (PDF/Word menu) and delete never overlap it.
        return (
          buttons.length === 3 &&
          buttons.every(
            (button) => button.scrollWidth <= button.clientWidth + 1,
          ) &&
          buttons.slice(1).every((next, i) => {
            const a = buttons[i].getBoundingClientRect(),
              b = next.getBoundingClientRect();
            return a.right <= b.left || a.bottom <= b.top;
          }) &&
          document.documentElement.scrollWidth <= innerWidth
        );
      },
    );
    await page.eval(() => {
      const trigger = document.querySelector(
        '.rf-library-download button[aria-haspopup="menu"]',
      );
      // A person opens the menu from an on-screen row; narrow cards push it below the fold.
      trigger.scrollIntoView({ block: "center" });
      trigger.click();
    });
    await check(
      page,
      `${width}: library download menu offers PDF and Word inside the viewport`,
      () => {
        const menu = document.querySelector(".rf-library-download [role=menu]");
        if (!menu) return false;
        const rect = menu.getBoundingClientRect();
        // The topmost element at the menu's last item must be the menu itself (not clipped or covered).
        const items = menu.querySelectorAll("[role=menuitem]");
        const last = items[items.length - 1].getBoundingClientRect();
        const hit = document.elementFromPoint(
          last.left + last.width / 2,
          last.top + last.height / 2,
        );
        const labels = [...menu.querySelectorAll("[role=menuitem]")].map(
          (item) => item.textContent.trim(),
        );
        return (
          labels.length === 2 &&
          labels[0].startsWith("PDF") &&
          labels[1].startsWith("Word (DOCX)") &&
          rect.left >= 0 &&
          rect.right <= innerWidth &&
          menu.contains(hit)
        );
      },
    );
    await page.screenshot({
      path: resolve(out, `library-actions-${width}.jpg`),
      quality: 88,
    });
    await page.eval(() => {
      [...document.querySelectorAll(".rf-library-download [role=menuitem]")]
        .find((item) => item.textContent.trim().startsWith("Word (DOCX)"))
        .click();
    });
    await wait(page, events("libraryDownload") + ".length===1");
    await check(
      page,
      `${width}: library Word download requests the saved version as DOCX`,
      events("libraryDownload") +
        '[0].format==="docx" && ' +
        events("libraryDownload") +
        "[0].version===1",
    );
    await page.close();
  }
  page = await openWriting("?view=tailoring&case=multiple", 1366, 768);
  await wait(
    page,
    () => !!document.querySelector("[aria-label='Choose suggestion']"),
  );
  await check(
    page,
    "review shows one suggestion while keeping all choices",
    () =>
      document.querySelectorAll(".rf-tailoring-proposal").length === 1 &&
      document.querySelector("[aria-label='Choose suggestion']").options
        .length === 2,
  );
  await page.eval(() =>
    document
      .querySelector(".rf-tailoring-proposal input[type=checkbox]")
      .click(),
  );
  await page.eval(() =>
    document.querySelector("[aria-label='Next suggestion']").click(),
  );
  await wait(
    page,
    'document.querySelector(".rf-tailoring-proposal").textContent.includes("Backend Developer")',
  );
  await check(
    page,
    "next suggestion preserves unseen choice and source preview",
    () =>
      document.querySelector(".rf-tailoring-proposal input").checked &&
      document
        .querySelector(".rf-tailoring-preview")
        .textContent.includes(
          "Backend developer building Python APIs and SQL data services.",
        ),
  );
  await page.eval(() =>
    document.querySelector("[aria-label='Previous suggestion']").click(),
  );
  await wait(
    page,
    'document.querySelector(".rf-tailoring-proposal").textContent.includes("Use suggestion: Summary")',
  );
  await check(
    page,
    "returning to suggestion preserves rejection",
    () => !document.querySelector(".rf-tailoring-proposal input").checked,
  );
  await page.eval(
    () =>
      (document.querySelector("[aria-label='Choose suggestion']").value = "1"),
  );
  await page.eval(() =>
    document
      .querySelector("[aria-label='Choose suggestion']")
      .dispatchEvent(new Event("change", { bubbles: true })),
  );
  await wait(
    page,
    'document.querySelector(".rf-tailoring-proposal").textContent.includes("Backend Developer")',
  );
  await page.screenshot({
    path: resolve(out, "tailor-multiple-1366.jpg"),
    quality: 88,
  });
  await click(page, "Save copy & download PDF");
  await wait(page, '!!document.querySelector(".rf-tailoring-ready")');
  await check(
    page,
    "save uses all review choices after navigation",
    events("apply") +
      "[0].selected.length===1 && " +
      events("apply") +
      '[0].selected[0]==="role-change"',
  );
  await page.close();
  page = await openWriting("?view=library");
  await wait(page, '!!document.querySelector(".rf-library-name")');
  await click(page, "Tailor for a job");
  await check(
    page,
    "library deep link opens direct tailoring",
    events("navigate") + '[0].path.endsWith("?action=tailor")',
  );
  await page.close();
  page = await openWriting("?view=library");
  await wait(page, '!!document.querySelector(".rf-library-name")');
  await click(page, "Start from scratch");
  await wait(page, events("create") + ".length===1");
  await check(
    page,
    "blank creation requires no profile or template step",
    events("navigate") + ".length===1",
  );
  await page.close();
  page = await openWriting("?view=import", 390, 844);
  const { root } = await page.send("DOM.getDocument");
  const { nodeId } = await page.send("DOM.querySelector", {
    nodeId: root.nodeId,
    selector: "input[type=file]",
  });
  await page.send("DOM.setFileInputFiles", { nodeId, files: [fixtureFile] });
  await wait(page, '!!document.querySelector(".rf-import-fullpage")');
  await wait(
    page,
    () =>
      !!document.querySelector(
        '[aria-label="Professional summary on resume page"]',
      ),
  );
  await check(
    page,
    "import review is full-page and unsaved",
    '!document.querySelector("[role=dialog]") && ' +
      events("createImport") +
      ".length===0",
  );
  await page.screenshot({ path: resolve(out, "import-390.jpg"), quality: 88 });
  await click(page, "Discard upload");
  await wait(page, '!!document.querySelector("[role=dialog]")');
  await click(page, "Keep reviewing");
  await check(
    page,
    "cancel discard preserves staged import",
    '!!document.querySelector(".rf-import-fullpage") && ' +
      events("createImport") +
      ".length===0",
  );
  await click(page, "Confirm import");
  await wait(page, events("createImport") + ".length===1");
  await check(
    page,
    "explicit import confirmation persists once",
    events("navigate") + ".length===1",
  );
  await page.close();
  for (const failure of ["atsUnauthorized", "atsFails"]) {
    page = await openWriting();
    await click(page, "Improve");
    await click(page, "Job fit");
    await wait(
      page,
      `${events("request")}.some(e=>e.path.endsWith("/ats-assessment"))`,
    );
    await fill(
      page,
      ".rf-ats-jd-input",
      "Backend Engineer: build Python APIs and PostgreSQL data services. Investigate failed requests.",
    );
    await page.eval((name) => {
      window.__resumeUx[name] = true;
    }, failure);
    await click(page, "Check job fit");
    await wait(
      page,
      '!!document.querySelector(".rf-ats-job-fit [role=alert]")',
    );
    await check(
      page,
      `${failure}: safe failure preserves JD with no false score`,
      '!!document.querySelector(".rf-ats-jd-input").value && !document.querySelector(".rf-ats-result") && !document.querySelector(".rf-ats-job-fit").textContent.includes("PRIVATE PROVIDER DEBUG")',
    );
    if (failure === "atsUnauthorized")
      await check(
        page,
        "401 asks for sign-in",
        'document.querySelector(".rf-ats-job-fit [role=alert]").textContent.includes("Sign in again")',
      );
    await page.close();
  }
  page = await openWriting();
  await click(page, "Improve");
  await click(page, "Job fit");
  await wait(
    page,
    `${events("request")}.some(e=>e.path.endsWith("/ats-assessment"))`,
  );
  await fill(
    page,
    ".rf-ats-jd-input",
    "Backend Engineer: build Python APIs and PostgreSQL data services. Investigate failed requests.",
  );
  await page.eval(() => {
    window.__resumeUx.delayAts = true;
  });
  await click(page, "Check job fit");
  await wait(page, 'typeof window.__resumeUx.resolveAts==="function"');
  await check(
    page,
    "working assessment prevents duplicate paid calls",
    () =>
      [...document.querySelectorAll(".rf-ats-job-fit button")].find(
        (button) => button.textContent.trim() === "Check job fit",
      ).disabled &&
      document.querySelector(".rf-ats-jd-input").disabled &&
      !document.querySelector(".rf-ats-result"),
  );
  await page.eval(() => window.__resumeUx.resolveAts());
  await wait(page, '!!document.querySelector(".rf-ats-result")');
  await click(page, "Write");
  await click(page, "Improve");
  await click(page, "Job fit");
  await wait(page, '!!document.querySelector(".rf-ats-result")');
  await check(
    page,
    "saved assessment restores JD and tailoring without a new paid request",
    () =>
      ![...document.querySelectorAll(".rf-ats-job-fit button")].find(
        (button) => button.textContent.trim() === "Tailor for this job",
      ).disabled &&
      document
        .querySelector(".rf-ats-job-excerpt")
        .textContent.includes("Backend Engineer") &&
      window.__resumeUx.events.filter((e) => e.name === "atsRun").length === 1,
  );
  await click(page, "Tailor for this job");
  await wait(page, '!!document.querySelector("[role=dialog]")');
  await check(page, "job-based improvement receives the checked JD", () =>
    document
      .querySelector(".rf-tailoring-job textarea")
      .value.includes("Backend Engineer"),
  );
  await click(page, "Back to resume");
  for (const status of ["ready", "saved", "queued"]) {
    await page.eval((status) => {
      window.__resumeUx.previousTailoringStatus = status;
    }, status);
    await click(page, "Tailor for this job");
    await wait(page, '!!document.querySelector("[role=dialog]")');
    if (status === "queued") {
      await wait(
        page,
        'document.querySelector("[role=dialog]").textContent.includes("another job is already in progress")',
      );
      await check(
        page,
        "another active job is explicit and never silently replaced",
        () =>
          !document.querySelector(".rf-tailoring-job") &&
          window.__resumeUx.events.every(
            (e) => !["start", "cancel"].includes(e.name),
          ),
      );
      await click(page, "Close and continue later");
    } else {
      await wait(
        page,
        '!!document.querySelector(".rf-tailoring-job textarea")',
      );
      await check(
        page,
        `${status}: previous job never replaces the checked JD`,
        () =>
          document
            .querySelector(".rf-tailoring-job textarea")
            .value.includes("Backend Engineer") &&
          !document.querySelector(".rf-tailoring-review") &&
          window.__resumeUx.events.every((e) => e.name !== "start"),
      );
      await click(page, "Back to resume");
    }
  }
  await page.eval(() => {
    window.__resumeUx.previousTailoringStatus = null;
  });
  await click(page, "Change job description");
  await check(
    page,
    "opening the JD editor retains the unchanged assessed score",
    '!!document.querySelector(".rf-ats-result") && document.querySelector(".rf-ats-jd-input").value.includes("Backend Engineer")',
  );
  await fill(
    page,
    ".rf-ats-jd-input",
    "Different job: build Java applications and operate Kafka data services with production incident response.",
  );
  await check(
    page,
    "changed JD hides stale coverage",
    '!document.querySelector(".rf-ats-result") && document.querySelector(".rf-ats-job-fit").textContent.includes("job description changed")',
  );
  await click(page, "Clear");
  await check(
    page,
    "clear removes job text without a paid request",
    'document.querySelector(".rf-ats-jd-input").value==="" && window.__resumeUx.events.filter(e=>e.name==="atsRun").length===1',
  );
  await page.eval(() => {
    delete window.__resumeUx.atsEvaluation.jdText;
  });
  await click(page, "Write");
  await click(page, "Improve");
  await click(page, "Job fit");
  await wait(page, '!!document.querySelector(".rf-ats-result")');
  await check(
    page,
    "historical scores stay visible with a clear JD-reuse fallback",
    () =>
      document.querySelector(".rf-ats-score-card").textContent.includes("50") &&
      document
        .querySelector(".rf-ats-job-context")
        .textContent.includes("older assessment") &&
      [...document.querySelectorAll(".rf-ats-job-fit button")].find(
        (b) => b.textContent.trim() === "Tailor for this job",
      ).disabled,
  );
  await click(page, "Edit resume");
  await check(
    page,
    "improvement action returns to the editable resume",
    () =>
      !document.querySelector(".rf-editor-tool-panel") &&
      document.querySelector(".rf-paper-stage").dataset.editorMode === "editor",
  );
  await page.close();
  page = await openWriting();
  await click(page, "Improve");
  await click(page, "Job fit");
  await wait(
    page,
    `${events("request")}.some(e=>e.path.endsWith("/ats-assessment"))`,
  );
  await fill(
    page,
    ".rf-ats-jd-input",
    "Backend Engineer: work on services and pipelines. Kubernetes is preferred for this position.",
  );
  await page.eval(() => {
    window.__resumeUx.atsPreferredOnly = true;
  });
  await click(page, "Check job fit");
  await wait(page, '!!document.querySelector(".rf-ats-result")');
  await check(
    page,
    "preferred-only jobs explain the score using preferred coverage",
    'document.querySelector(".rf-ats-result").textContent.includes("0 of 1 preferred") && !document.querySelector(".rf-ats-result").textContent.includes("0 of 0 required")',
  );
  await page.close();
  for (const [width, height] of [
    [1440, 900],
    [768, 1024],
    [390, 844],
  ]) {
    page = await open("", width, height);
    await wait(page, '!!document.querySelector(".rf-readability-panel")');
    await check(
      page,
      `${width}: no PDF work on initial load`,
      `${events("readabilityRun")}.length===0`,
    );
    await click(page, "Check readability");
    await wait(page, '!!document.querySelector(".rf-readability-result")');
    await check(
      page,
      `${width}: readability uses one explicit saved-version request`,
      `${events("readabilityRun")}.length===1 && ${events("readabilityRun")}[0].expectedVersion===1 && ${events("atsRun")}.length===0 && ${events("start")}.length===0`,
    );
    await check(
      page,
      `${width}: readable result has no invented score`,
      () =>
        document
          .querySelector(".rf-readability-result")
          .textContent.includes("Text recovered in order") &&
        !document.querySelector('.rf-readability-panel [role="meter"]'),
    );
    await page.screenshot({
      path: resolve(out, `readability-result-${width}.jpg`),
      quality: 88,
    });
    await click(page, "View extracted text");
    await wait(page, '!!document.querySelector(".rf-readability-extracted")');
    await check(
      page,
      `${width}: preview preserves readable full text and viewport`,
      () =>
        document
          .querySelector(".rf-readability-extracted")
          .textContent.includes("Morgan Example") &&
        document.documentElement.scrollWidth <= innerWidth &&
        Number.parseFloat(
          getComputedStyle(document.querySelector(".rf-readability-extracted"))
            .fontSize,
        ) >= 16,
    );
    await page.screenshot({
      path: resolve(out, `readability-preview-${width}.jpg`),
      quality: 88,
    });
    await page.eval(() =>
      document.querySelector('[aria-label="Next extracted page"]').click(),
    );
    await check(
      page,
      `${width}: page navigation is real and bounded`,
      () =>
        document
          .querySelector(".rf-readability-extracted")
          .textContent.includes("pytest") &&
        document.querySelector('[aria-label="Next extracted page"]').disabled &&
        !document.querySelector('[aria-label="Previous extracted page"]')
          .disabled,
    );
    await click(page, "Back to improvements");
    await page.eval(() =>
      document.getElementById("rf-improve-tab-readability").focus(),
    );
    await page.send("Input.dispatchKeyEvent", {
      type: "keyDown",
      key: "ArrowRight",
      code: "ArrowRight",
      windowsVirtualKeyCode: 39,
    });
    await page.send("Input.dispatchKeyEvent", {
      type: "keyUp",
      key: "ArrowRight",
      code: "ArrowRight",
      windowsVirtualKeyCode: 39,
    });
    await check(
      page,
      `${width}: improvement tabs support keyboard switching`,
      () =>
        document
          .getElementById("rf-improve-tab-job-fit")
          .getAttribute("aria-selected") === "true" &&
        document.activeElement.id === "rf-improve-tab-job-fit" &&
        document.getElementById("rf-improve-readability").hidden,
    );
    await click(page, "Readability");
    await check(
      page,
      `${width}: switching tasks retains the checked result`,
      `${events("readabilityRun")}.length===1 && !!document.querySelector(".rf-readability-result")`,
    );
    await click(page, "Write");
    await click(page, "Improve");
    await wait(page, '!!document.querySelector(".rf-readability-result")');
    await check(
      page,
      `${width}: reopening uses a saved result without rerendering`,
      `${events("readabilityRun")}.length===1`,
    );
    await page.close();
    page = await open("", width, height);
    await page.eval(() => {
      window.__resumeUx.longReadability = true;
    });
    await click(page, "Check readability");
    await click(page, "View extracted text");
    await check(
      page,
      `${width}: long preview scrolls within a bounded dialog`,
      () => {
        const dialog = document.querySelector(".rf-readability-dialog"),
          body = document.querySelector(".rf-readability-dialog-body"),
          r = dialog.getBoundingClientRect(),
          footer = dialog.lastElementChild.getBoundingClientRect();
        return (
          r.top >= 0 &&
          r.bottom <= innerHeight &&
          r.width >= Math.min(700, innerWidth - 64) &&
          body.scrollHeight > body.clientHeight &&
          document.querySelector(".rf-readability-extracted").scrollHeight <=
            document.querySelector(".rf-readability-extracted").clientHeight +
              1 &&
          footer.bottom <= innerHeight &&
          document.documentElement.scrollWidth <= innerWidth
        );
      },
    );
    await page.screenshot({
      path: resolve(out, `readability-long-preview-${width}.jpg`),
      quality: 88,
    });
    await click(page, "Back to improvements");
    await check(
      page,
      `${width}: selected improvement tab has a visible treatment`,
      () => {
        const active = getComputedStyle(
            document.getElementById("rf-improve-tab-readability"),
          ),
          inactive = getComputedStyle(
            document.getElementById("rf-improve-tab-job-fit"),
          );
        return (
          active.backgroundColor !== inactive.backgroundColor &&
          active.color !== inactive.color
        );
      },
    );
    await page.close();
  }
  page = await open();
  await page.eval(() => {
    window.__resumeUx.readabilityNeedsReview = true;
  });
  await click(page, "Check readability");
  await wait(page, '!!document.querySelector(".rf-readability-result")');
  await check(
    page,
    "measured problems name source sections and quoted text",
    () =>
      document.querySelector(".rf-readability-result").dataset.status ===
        "needs_review" &&
      document
        .querySelector(".rf-readability-result")
        .textContent.includes("Built Python APIs") &&
      document.querySelectorAll(".rf-readability-issue").length === 2,
  );
  await page.screenshot({
    path: resolve(out, "readability-issues-1440.jpg"),
    quality: 88,
  });
  await click(page, "Edit resume");
  await editSummary(
    page,
    "Updated supported summary with PostgreSQL service details.",
  );
  await click(page, "Improve");
  await check(
    page,
    "unsaved edits hide obsolete readability and offer Save changes",
    () =>
      !document.querySelector(".rf-readability-result") &&
      [...document.querySelectorAll(".rf-readability-panel button")].some(
        (b) => b.textContent.trim() === "Save changes",
      ),
  );
  await page.eval(() => {
    window.__resumeUx.readabilityNeedsReview = false;
  });
  await page.eval(() =>
    [...document.querySelectorAll(".rf-readability-panel button")]
      .find((b) => b.textContent.trim() === "Save changes")
      .click(),
  );
  await wait(page, `${events("saveComplete")}.length===1`);
  await wait(
    page,
    '[...document.querySelectorAll(".rf-readability-panel button")].some(b=>b.textContent.trim()==="Check readability"&&!b.disabled)',
  );
  await check(
    page,
    "saving does not silently perform PDF work",
    `${events("readabilityRun")}.length===1 && window.__resumeUx.version===2`,
  );
  await click(page, "Check readability");
  await wait(page, '!!document.querySelector(".rf-readability-result")');
  await check(
    page,
    "next check binds the newly saved version",
    `${events("readabilityRun")}.length===2 && ${events("readabilityRun")}[1].expectedVersion===2 && document.querySelector(".rf-readability-result").textContent.includes("version 2")`,
  );
  await page.close();
  for (const flag of [
    "readabilityFails",
    "readabilityUnauthorized",
    "staleReadability",
  ]) {
    page = await open();
    await page.eval((flag) => {
      window.__resumeUx[flag] = true;
    }, flag);
    await click(page, "Check readability");
    await wait(
      page,
      '!!document.querySelector(".rf-readability-panel [role=alert]")',
    );
    await check(
      page,
      `${flag}: errors never expose a false result or raw diagnostics`,
      () =>
        !document.querySelector(".rf-readability-result") &&
        !document
          .querySelector(".rf-readability-panel")
          .textContent.includes("PRIVATE DEBUG DATA"),
    );
    await page.close();
  }
  page = await open();
  await page.eval(() => {
    window.__resumeUx.delayReadability = true;
    window.__resumeUx.readabilityXss = true;
  });
  await click(page, "Check readability");
  await wait(page, 'typeof window.__resumeUx.resolveReadability==="function"');
  await check(
    page,
    "PDF work prevents duplicate clicks",
    () =>
      [...document.querySelectorAll(".rf-readability-panel button")].find(
        (b) => b.textContent.trim() === "Checking PDF…",
      ).disabled && !document.querySelector(".rf-readability-result"),
  );
  await page.eval(() => window.__resumeUx.resolveReadability());
  await wait(page, '!!document.querySelector(".rf-readability-result")');
  await click(page, "View extracted text");
  await check(
    page,
    "extracted document markup is displayed as text",
    () =>
      document
        .querySelector(".rf-readability-extracted")
        .textContent.includes("<script>") &&
      !document.querySelector(".rf-readability-extracted script") &&
      !window.__readabilityUnsafe,
  );
  await page.close();
  page = await openWriting("?theme=light", 1440, 1000);
  await wait(page, '!!document.querySelector(".rf-paper-stage")');
  await page.screenshot({
    path: resolve(out, "editor-light-1440.jpg"),
    quality: 88,
  });
  await check(
    page,
    "light theme uses real Studio tokens",
    'getComputedStyle(document.documentElement).getPropertyValue("--background").trim()==="#f5f3f8"',
  );
  await page.close();
  // Master profile: sections, validation, reviewed import, duplicates and removal.
  const fillLabel = (target, label, value) =>
    target.eval(
      ({ label, value }) => {
        const scope = [...document.querySelectorAll("[role=dialog]")].at(-1);
        const el = [...scope.querySelectorAll("label")].find((l) =>
          l.textContent.trim().startsWith(label),
        )?.control;
        if (!el) throw new Error("Missing field: " + label);
        const setter = Object.getOwnPropertyDescriptor(
          el.tagName === "TEXTAREA"
            ? HTMLTextAreaElement.prototype
            : HTMLInputElement.prototype,
          "value",
        ).set;
        setter.call(el, value);
        el.dispatchEvent(new Event("input", { bubbles: true }));
      },
      { label, value },
    );
  const writes = `${events("profileWrite")}.length`;
  for (const [width, height] of [
    [1440, 900],
    [390, 844],
  ]) {
    const mp = await open("?view=master-profile", width, height);
    await wait(mp, '!!document.querySelector(".rf-profile-sections")');
    await check(
      mp,
      `${width}: master profile shows all five sections`,
      () => document.querySelectorAll(".rf-profile-section").length === 5,
    );
    await click(mp, "Add role");
    await wait(mp, '!!document.querySelector("[role=dialog] form")');
    await click(mp, "Save role");
    await wait(
      mp,
      '!!document.querySelector("[role=dialog] [aria-invalid=true]")',
    );
    await check(
      mp,
      `${width}: empty role names the missing field and focuses it`,
      () =>
        document.activeElement?.getAttribute("aria-invalid") === "true" &&
        document
          .querySelector("[role=dialog]")
          .textContent.includes("Enter job title."),
    );
    await fillLabel(mp, "Job title", "Platform Engineer");
    await fillLabel(mp, "Company or organization", "Example Co");
    await fillLabel(mp, "Start", "2021-03");
    await fillLabel(mp, "End", "2020");
    await click(mp, "Save role");
    await wait(
      mp,
      '!!document.querySelector("[role=dialog] [aria-invalid=true]")',
    );
    await check(
      mp,
      `${width}: end before start is caught before any write`,
      `document.querySelector("[role=dialog]").textContent.includes("end date on or after") && ${writes}===0`,
    );
    await fillLabel(mp, "End", "2023-06");
    await click(mp, "Save role");
    await wait(
      mp,
      '!document.querySelector("[role=dialog]") && document.querySelector(".rf-profile-section").textContent.includes("Platform Engineer")',
    );
    await check(
      mp,
      `${width}: saved role is listed with one revisioned write`,
      `${writes}===1 && document.body.innerText.includes("Added Platform Engineer · Example Co.")`,
    );
    await click(mp, "Import facts");
    await click(mp, "Review facts");
    await wait(mp, '!!document.querySelector(".rf-profile-import-list")');
    await check(
      mp,
      `${width}: resume import is staged for review, nothing written`,
      `(()=>{const t=document.querySelector("[role=dialog]").textContent;return t.includes("Backend Developer · Demo Systems")&&t.includes("Python")&&t.includes("Nothing is added until you choose.")&&!t.includes("Morgan")&&${writes}===1})()`,
    );
    const addLabel = await mp.eval(() =>
      [...document.querySelectorAll("[role=dialog] button")]
        .map((b) => b.textContent.trim())
        .find((t) => /^Add \d+ selected$/.test(t)),
    );
    const picked = Number(/\d+/.exec(addLabel)[0]);
    await click(mp, addLabel);
    await wait(mp, '!document.querySelector("[role=dialog]")');
    await check(
      mp,
      `${width}: only selected facts are added, one write each`,
      `${writes}===${String(1 + picked)} && document.querySelector(".rf-profile-section").textContent.includes("Backend Developer")`,
    );
    await click(mp, "Import facts");
    await click(mp, "Review facts");
    await wait(mp, '!!document.querySelector(".rf-profile-import-list")');
    await check(
      mp,
      `${width}: re-import flags duplicates and selects none`,
      () =>
        document
          .querySelector("[role=dialog]")
          .textContent.includes("Already in your profile") &&
        [...document.querySelectorAll("[role=dialog] button")].some(
          (b) => b.textContent.trim() === "Add 0 selected" && b.disabled,
        ),
    );
    await click(mp, "Cancel");
    await wait(mp, '!document.querySelector("[role=dialog]")');
    await mp.eval(() =>
      document
        .querySelector('[aria-label="Remove Platform Engineer · Example Co"]')
        .click(),
    );
    await wait(mp, '!!document.querySelector("[role=alertdialog]")');
    await mp.eval(() =>
      [...document.querySelectorAll("[role=alertdialog] button")]
        .find((b) => b.textContent.trim() === "Remove")
        .click(),
    );
    await wait(
      mp,
      '!document.querySelector("[role=alertdialog]") && !document.querySelector(".rf-profile-section").textContent.includes("Platform Engineer")',
    );
    await check(
      mp,
      `${width}: removal needs confirmation and keeps the page in bounds`,
      `${writes}===${String(2 + picked)} && document.documentElement.scrollWidth <= innerWidth`,
    );
    await mp.screenshot({
      path: resolve(out, `master-profile-${width}.jpg`),
      quality: 80,
    });
    await mp.close();
  }
  const fresh = await open("?view=master-profile&profile-empty", 1440, 900);
  await click(fresh, "Start my master profile");
  await wait(fresh, '!!document.querySelector(".rf-profile-form")');
  await check(
    fresh,
    "no profile: starting one shows details first, sections after saving",
    () =>
      !document.querySelector(".rf-profile-sections") &&
      document.body.innerText.includes("Save your details to add experience"),
  );
  await fresh.close();
  writeFileSync(
    resolve(out, "browser-results.json"),
    JSON.stringify(
      {
        scope:
          "Actual React components with isolated synthetic API fixtures. No live provider or database calls.",
        passed: results.length,
        results,
      },
      null,
      2,
    ),
  );
  console.log(JSON.stringify({ passed: results.length, out }));
} catch (error) {
  writeFileSync(resolve(out, "browser-failure.txt"), String(error.stack));
  if (lastPage) {
    console.log(
      JSON.stringify(
        await lastPage.eval(
          "({text:document.body.innerText,events:window.__resumeUx?.events})",
        ),
      ),
    );
    await lastPage
      .screenshot({ path: resolve(out, "browser-failure.jpg"), quality: 85 })
      .catch(() => {});
  }
  throw error;
} finally {
  await browser.close();
  await server.close();
}
