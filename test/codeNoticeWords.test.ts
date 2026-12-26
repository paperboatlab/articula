// What the line about a folder's code says, and which keys it has, for each who it says it to (shell/codeNotice.tsx).
import assert from "node:assert/strict";
import { test } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { MESSAGES } from "../src/messages.ts";
import { CodeNotice, type HeldCode } from "../src/shell/codeNotice.tsx";

const CODE: HeldCode = {
  held: true,
  key: "k",
  file: "Greenhouse/package.mo",
  path: "/lab/Greenhouse/package.mo",
  line: 4,
  inside: true,
  class: "Greenhouse.readProbe",
  changed: false,
  shared: false,
  may_run: true,
  unsaved: false,
  gone: false,
};

/** The line's words and its keys' names, as drawn. */
function said(more: Partial<HeldCode>) {
  const html = renderToStaticMarkup(
    createElement(CodeNotice, {
      code: { ...CODE, ...more },
      onShow: () => {},
      onAllow: () => {},
      onOpenAgain: () => {},
    }),
  );
  const text = (part: string) =>
    part
      .replace(/<[^>]+>/g, "")
      .replaceAll("&#x27;", "'")
      .trim();
  return {
    words: text(/<p>(.*?)<\/p>/s.exec(html)?.[1] ?? ""),
    keys: [...html.matchAll(/<button[^>]*>(.*?)<\/button>/gs)].map((m) => text(m[1])),
  };
}

test("the folder's code: named by its own name and file, shown or allowed", () => {
  assert.deepEqual(said({}), {
    words:
      "This folder has code that can run a program. readProbe in Greenhouse/package.mo. Until you allow it, " +
      "the diagram is drawn without the values it computes.",
    keys: ["Show code", "Allow"],
  });
  assert.match(said({ class: "Greenhouse.'read.it'" }).words, / 'read\.it' in /);
});

test("code that was allowed and changed since says so", () => {
  assert.deepEqual(said({ changed: true }), {
    words: "The code you allowed has changed. readProbe in Greenhouse/package.mo, changed outside Articula.",
    keys: ["Show code", "Allow"],
  });
});

test("a guest of a shared hub who may run code allows it as at their own desk; one who may not has no key", () => {
  const at = "This hub has code that can run a program. readProbe in Greenhouse/package.mo. ";
  assert.deepEqual(said({ shared: true }), {
    words: `${at}Until you allow it, the diagram is drawn without the values it computes.`,
    keys: ["Show code", "Allow"],
  });
  // in a hub it may have changed by the hand of somebody who may only edit, in Articula
  assert.equal(
    said({ shared: true, changed: true }).words,
    "The code you allowed has changed. readProbe in Greenhouse/package.mo.",
  );
  assert.deepEqual(said({ shared: true, may_run: false }), {
    words: `${at}The host hasn't let you run code in this hub. Ask the host to allow it.`,
    keys: ["Show code"],
  });
  assert.deepEqual(said({ shared: true, may_run: false, path: "", inside: false }).keys, []);
});

test("code that couldn't be checked has nothing to allow", () => {
  assert.deepEqual(said({ key: "", class: "", file: "", path: "" }), {
    words: "Articula couldn't check this folder's code. It isn't evaluated.",
    keys: [],
  });
});

test("a file with unsaved changes that changed or went outside says what Save and Open again do", () => {
  const unsaved = { key: "", class: "", line: 0, unsaved: true };
  assert.deepEqual(said(unsaved), {
    words: "Greenhouse/package.mo changed outside Articula: Save keeps your changes, Open again takes the file's.",
    keys: ["Open again"],
  });
  assert.deepEqual(said({ ...unsaved, gone: true }), {
    words:
      "Greenhouse/package.mo was deleted outside Articula: Save as writes it, with your changes, where you choose.",
    keys: [],
  });
  // Save is Save as then: the message says the same
  const { fix } = MESSAGES.find((m) => m.id === "articula.msg.file-removed")!;
  assert.match(fix, /^Save as writes it, with your changes, where you choose\./);
});
