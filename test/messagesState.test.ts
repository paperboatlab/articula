// The model's messages (src/state/messages.ts) through the page's reducer (src/state/page.tsx).
import assert from "node:assert/strict";
import { test } from "node:test";
import type { Message } from "@paperboatlab/ui";
import { listed, messagesReducer, NO_MESSAGES, parseWaits } from "../src/state/messages.ts";
import { firstPage, pageReducer } from "../src/state/page.tsx";
import type { RunFailure } from "../src/store/index.tsx";

const warn = (text: string): Message => ({ level: "warning", text });
const card = (f: RunFailure): Message => ({ level: "error", text: `stopped: ${f.text}` });

test("a check keeps its reply and its messages, and leaves nothing selected", () => {
  let s = messagesReducer(NO_MESSAGES, { type: "messages/select", message: warn("old") });
  const check = { reply: "Check of Tank completed successfully.", messages: [warn("unused parameter")] };
  s = messagesReducer(s, { type: "messages/check", check });
  assert.equal(s.lastCheck, check);
  assert.deepEqual(s.checked, check.messages);
  assert.equal(s.selected, null);
  // Check all says its messages with no reply of its own
  s = messagesReducer(s, { type: "messages/checked", messages: [] });
  assert.deepEqual([s.checked, s.lastCheck], [[], check]);
});

test("the text's messages change nothing when they are the same again", () => {
  const s = messagesReducer(NO_MESSAGES, { type: "messages/parsed", messages: [warn("a")] });
  assert.equal(messagesReducer(s, { type: "messages/parsed", messages: [warn("a")] }), s);
  assert.notEqual(messagesReducer(s, { type: "messages/parsed", messages: [warn("b")] }), s);
});

test("the list: a stopped run's card first, then the text's, Check's and the run's", () => {
  let s = messagesReducer(NO_MESSAGES, { type: "messages/ran", messages: [warn("ran")] });
  s = messagesReducer(s, { type: "messages/drawn", messages: [warn("drawn")] });
  s = messagesReducer(s, { type: "messages/checked", messages: [warn("checked")] });
  s = messagesReducer(s, { type: "messages/parsed", messages: [warn("parsed")] });
  assert.deepEqual(
    listed(s, card).map((m) => m.text),
    ["parsed", "checked", "ran", "drawn"],
  );
  const stopped = { kind: "assert", text: "h > hmax" } as RunFailure;
  s = messagesReducer(s, { type: "messages/stopped", stopped });
  assert.equal(messagesReducer(s, { type: "messages/stopped", stopped }), s);
  assert.deepEqual(
    listed(s, card).map((m) => m.text),
    ["stopped: h > hmax", "parsed", "checked", "ran", "drawn"],
  );
});

test("a text that doesn't parse makes Simulate wait; a new document starts with no messages", () => {
  let s = messagesReducer(NO_MESSAGES, { type: "messages/parsed", messages: [warn("a")] });
  assert.equal(parseWaits(s), undefined);
  s = messagesReducer(s, { type: "messages/parsed", messages: [{ level: "error", text: "missing ;" }] });
  assert.match(parseWaits(s) ?? "", /doesn't parse/);
  assert.equal(messagesReducer(s, { type: "messages/clear" }), NO_MESSAGES);
});

test("the page routes messages/ actions to the messages, and leaves the other parts as they were", () => {
  const page = firstPage();
  const next = pageReducer(page, { type: "messages/ran", messages: [warn("ran")] });
  assert.deepEqual(next.messages.ranSaid, [warn("ran")]);
  assert.equal(next.dialogs, page.dialogs);
  assert.equal(next.console, page.console);
  assert.equal(pageReducer(next, { type: "messages/select", message: null }), next);
});
