import test from "node:test";
import assert from "node:assert/strict";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { AsciiSpotlight } from "../dist/index.js";

// Synthetic device: only the listed media queries match.
const renderOn = (queries, props = {}) => {
  globalThis.window = {
    matchMedia: (query) => ({
      matches: queries.includes(query),
      addEventListener() {},
      removeEventListener() {},
    }),
  };
  try {
    return renderToStaticMarkup(createElement(AsciiSpotlight, props));
  } finally {
    delete globalThis.window;
  }
};

const phone = ["(max-width: 768px)", "(pointer: coarse)"];
const devices = [phone, ["(pointer: coarse)"], ["(max-width: 768px)"], []];

test("phones, touch screens and desktops animate the ASCII field", () => {
  for (const device of devices) {
    const html = renderOn(device);
    assert.match(html, /data-decorative-state="canvas-active"/);
    assert.match(html, /<canvas>/);
  }
});

test("reduced motion and quiet mode keep the static field on every device", () => {
  for (const device of devices) {
    for (const html of [
      renderOn([...device, "(prefers-reduced-motion: reduce)"]),
      renderOn(device, { reducedMotion: true }),
    ]) {
      assert.match(html, /data-decorative-state="static-fallback"/);
      assert.doesNotMatch(html, /<canvas/);
      assert.match(html, /^<div aria-hidden="true"/);
    }
  }
});
