// articula#653: a pin and a Delete change the folder, so each is asked once and waits for its own answer, also while
// OpenModelica works on a call of this window. Asked again behind that call, a pin that failed would look pinned until it
// is done, and one that was slow would be done a second time. The real OmcClient over a fake server that, as ours does,
// answers one message at a time on each connection.

import assert from "node:assert/strict";
import { test } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { OmcClient, type OmcStatus } from "../src/omc/omc.ts";
import { useStudioStore, type Actions } from "../src/store/index.tsx";

const asked: string[] = [];
let answer = { after: 0, reply: { ok: true } as object };

class FakeSocket extends EventTarget {
  onmessage?: (event: MessageEvent) => void;
  private busy = false;
  constructor(readonly url: string) {
    super();
    setTimeout(() => {
      this.dispatchEvent(new Event("open"));
      this.says({ type: "server", id: "a" });
    });
  }
  private says(message: object) {
    const event = new MessageEvent("message", { data: JSON.stringify(message) });
    this.dispatchEvent(event);
    this.onmessage?.(event);
  }
  send(text: string) {
    const message = JSON.parse(text) as { id: number; op: string };
    if (this.busy) return; // behind the run: not answered before that is
    if (message.op === "omc") return void (this.busy = true);
    asked.push(message.op);
    const { after, reply } = answer;
    setTimeout(() => this.says({ id: message.id, ...reply }), after);
  }
  close() {}
}
(globalThis as { WebSocket: unknown }).WebSocket = FakeSocket;

const STATUS: OmcStatus = { state: "ready", version: "OpenModelica 1.27.0" };
function within<T>(p: Promise<T>, ms: number): Promise<T> {
  let late: ReturnType<typeof setTimeout> | undefined;
  const none = new Promise<never>((_, no) => (late = setTimeout(() => no(new Error("no answer")), ms)));
  return Promise.race([p, none]).finally(() => clearTimeout(late));
}

function store(omc: OmcClient): Actions {
  let actions: Actions | undefined;
  const Probe = () => ((actions = useStudioStore(omc, STATUS).actions), null);
  renderToStaticMarkup(createElement(Probe));
  return actions!;
}

test("a pin that fails and a Delete that is slow are each asked once, while OpenModelica works", async () => {
  const omc = new OmcClient("ws://once");
  const actions = store(omc);
  await omc.op("workspace");
  void omc.call("simulate(Rig)").catch(() => {}); // a run that goes
  await new Promise((done) => setTimeout(done, 10)); // on its way
  answer = { after: 10, reply: { ok: false, msg: "articula.msg.not-pinned", error: "the disk is full" } };
  await assert.rejects(within(actions.pinRun("Rig", 1, true), 2000), /the disk is full/);
  answer = { after: 5500, reply: { ok: true, result: { lost: [1] } } }; // longer than a read is given
  assert.deepEqual(await within(actions.removeRuns("Rig", [1]), 8000), [1]);
  assert.deepEqual(
    asked.filter((op) => op !== "workspace"),
    ["run_pin", "runs_remove"],
  );
  omc.close();
});
