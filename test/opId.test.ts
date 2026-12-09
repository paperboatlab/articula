// articula#236: a reply is matched to its call by the message's `id`. An op argument of that name (the trash's entry,
// an example) once replaced it, so the reply matched nothing and the store's op queue waited for ever: Undo of Move to
// trash restored the file, then every later open stayed at "Opening…". The real OmcClient over a fake WebSocket that
// answers as the server does (`id` from the message, the rest from the op's own arguments).

import assert from "node:assert/strict";
import { test } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { OmcClient, type OmcStatus } from "../src/omc/omc.ts";
import { useStudioStore, type Actions } from "../src/store/index.tsx";

const sent: Record<string, unknown>[] = [];

class FakeSocket extends EventTarget {
  constructor(readonly url: string) {
    super();
    setTimeout(() => this.dispatchEvent(new Event("open")));
  }
  send(text: string) {
    const msg = JSON.parse(text) as Record<string, unknown>;
    sent.push(msg);
    // the server: its reply's id is the message's; trash_restore reads the entry it restores
    const result =
      msg.op === "trash_restore"
        ? { path: `${String(msg.entry)}.mo`, kind: "file", file: `/w/${String(msg.entry)}.mo` }
        : {};
    setTimeout(() => {
      const reply = new MessageEvent("message", { data: JSON.stringify({ id: msg.id, ok: true, result }) });
      this.dispatchEvent(reply);
    });
  }
  close() {}
}
(globalThis as { WebSocket: unknown }).WebSocket = FakeSocket;

const STATUS: OmcStatus = { state: "ready", version: "OpenModelica 1.27.0" };
const within = <T>(p: Promise<T>, what: string) =>
  Promise.race([p, new Promise<never>((_, no) => setTimeout(() => no(new Error(`${what}: no reply matched`)), 500))]);

function store(omc: OmcClient): Actions {
  let actions: Actions | undefined;
  const Probe = () => ((actions = useStudioStore(omc, STATUS).actions), null);
  renderToStaticMarkup(createElement(Probe));
  return actions!;
}

test("restore and delete forever from the trash answer, and the op after them does too (articula#236)", async () => {
  const omc = new OmcClient("ws://fake");
  const a = store(omc);
  const back = await within(a.trashRestore("2026-12-07T08-28-03-449Z-6a9976"), "trash_restore");
  assert.equal(back.path, "2026-12-07T08-28-03-449Z-6a9976.mo");
  await within(a.trashDelete("2026-12-07T08-30-00-000Z-abcdef"), "trash_delete");
  await within(a.trashEmpty(), "the queue after them");
  const ops = sent.filter((m) => String(m.op).startsWith("trash_"));
  assert.deepEqual(
    ops.map((m) => [m.op, m.entry, typeof m.id]),
    [
      ["trash_restore", "2026-12-07T08-28-03-449Z-6a9976", "number"],
      ["trash_delete", "2026-12-07T08-30-00-000Z-abcdef", "number"],
      ["trash_empty", undefined, "number"],
    ],
  );
  omc.close();
});

test("no op argument can stand for the message's id (articula#236)", async () => {
  const omc = new OmcClient("ws://fake");
  // @ts-expect-error: `id` is the message's own
  await assert.rejects(omc.op("example_copy", { id: "modelica/01-decay", to: "/w" }), /"id" is the message's own/);
  await within(omc.op("example_copy", { example: "modelica/01-decay", to: "/w" }), "example_copy");
  assert.deepEqual(sent.at(-1), { op: "example_copy", example: "modelica/01-decay", to: "/w", id: sent.at(-1)!.id });
  omc.close();
});
