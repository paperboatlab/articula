// The window's dialogs (src/state/dialogs.ts) and the page's reducer over them (src/state/page.tsx).
import assert from "node:assert/strict";
import { test } from "node:test";
import { dialogsReducer, NO_DIALOGS } from "../src/state/dialogs.ts";
import { firstPage, pageReducer } from "../src/state/page.tsx";

test("a dialog opens and shuts; one already so is the same state", () => {
  const open = dialogsReducer(NO_DIALOGS, { type: "dialogs/open", dialog: "about" });
  assert.equal(open.about, true);
  assert.equal(dialogsReducer(open, { type: "dialogs/open", dialog: "about" }), open);
  const shut = dialogsReducer(open, { type: "dialogs/close", dialog: "about" });
  assert.deepEqual(shut, NO_DIALOGS);
  assert.equal(dialogsReducer(shut, { type: "dialogs/close", dialog: "about" }), shut);
});

test("Settings opens on a page, Help on a query (an empty one too), New class in a package", () => {
  let s = dialogsReducer(NO_DIALOGS, { type: "dialogs/settings", page: "shortcuts" });
  assert.equal(s.settings, "shortcuts");
  s = dialogsReducer(s, { type: "dialogs/help", query: "" });
  assert.equal(s.help, "");
  s = dialogsReducer(s, { type: "dialogs/newClass", within: "Tanks" });
  assert.deepEqual(s.newClass, { within: "Tanks" });
  s = dialogsReducer(s, { type: "dialogs/newClass" });
  assert.deepEqual(s.newClass, { within: undefined });
  for (const dialog of ["settings", "help", "newClass"] as const)
    s = dialogsReducer(s, { type: "dialogs/close", dialog });
  assert.deepEqual(s, NO_DIALOGS);
});

test("the page keeps its state when an action changes nothing", () => {
  const page = firstPage();
  assert.equal(pageReducer(page, { type: "dialogs/close", dialog: "trash" }), page);
  assert.equal(pageReducer(page, { type: "dialogs/open", dialog: "trash" }).dialogs.trash, true);
});
