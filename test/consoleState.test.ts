// The Console's state (src/state/console.ts) through the page's reducer (src/state/page.tsx).
import assert from "node:assert/strict";
import { test } from "node:test";
import { consoleReducer, logErrors, NO_CONSOLE } from "../src/state/console.ts";
import { firstPage, pageReducer } from "../src/state/page.tsx";

test("the Console opens on a tab, toggles on the tab it had, and closes", () => {
  let s = consoleReducer(NO_CONSOLE, { type: "console/open", tab: "messages" });
  assert.deepEqual([s.shown, s.tab], [true, "messages"]);
  assert.equal(consoleReducer(s, { type: "console/open", tab: "messages" }), s);
  s = consoleReducer(s, { type: "console/toggle" });
  assert.deepEqual([s.shown, s.tab], [false, "messages"]);
  s = consoleReducer(s, { type: "console/toggle" });
  assert.deepEqual([s.shown, s.tab], [true, "messages"]);
  s = consoleReducer(s, { type: "console/tab", tab: "log" });
  s = consoleReducer(s, { type: "console/close" });
  assert.deepEqual([s.shown, s.tab], [false, "log"]);
  assert.equal(consoleReducer(s, { type: "console/close" }), s);
});

test("the log keeps its lines in order, and counts its errors", () => {
  let s = consoleReducer(NO_CONSOLE, { type: "console/log", line: { level: "info", text: "omc ready" } });
  s = consoleReducer(s, { type: "console/log", line: { level: "error", text: "no such class" } });
  assert.deepEqual(
    s.logs.map((l) => l.text),
    ["omc ready", "no such class"],
  );
  assert.equal(logErrors(s), 1);
});

test("the page routes a Console action to the Console, and leaves the dialogs be", () => {
  const page = firstPage();
  const next = pageReducer(page, { type: "console/open", tab: "log" });
  assert.equal(next.console.shown, true);
  assert.equal(next.dialogs, page.dialogs);
  assert.equal(pageReducer(next, { type: "console/open", tab: "log" }), next);
});
