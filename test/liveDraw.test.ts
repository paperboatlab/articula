// A drawing on the diagram of a shared hub (src/live/draw.ts, articula#517): what the server answers goes into the live
// text as one step of the one who drew, beside what others typed meanwhile. The server here is a stand-in that writes
// into the text it is sent; server/tests has the real one, test/shared/draw.test.ts the two together.
import assert from "node:assert/strict";
import { test } from "node:test";
import { undo, undoDepth } from "@codemirror/commands";
import { drawLive } from "../src/live/draw.ts";
import { liveText } from "../src/live/liveText.ts";
import type { LiveText } from "../src/live/types.ts";
import type { OmcCalls } from "../src/omc/omc.ts";
import { memoryHub } from "./pages/liveMemory.ts";

const RIG = [
  "model Rig",
  "  Amp a(k = 2);",
  "  Amp b;",
  "  Real x;",
  "equation",
  "  x = time;",
  "  connect(a.y, b.u);",
  "end Rig;",
  "",
].join("\n");

/** A hub with `text`, Ada's and Ben's windows of it, and a server that takes the part b with its wire out of the text
 *  it is sent, once `meanwhile` has happened. */
async function furuta(text = RIG, meanwhile: (ben: LiveText, turn: number) => unknown = () => {}) {
  const hub = memoryHub({ "Rig.mo": text });
  const ada = liveText("Rig.mo", hub.window("Rig.mo", "Ada", 1));
  const ben = liveText("Rig.mo", hub.window("Rig.mo", "Ben", 2));
  await hub.settle();
  const asked: Record<string, unknown>[] = [];
  const op = async (name: string, said: Record<string, unknown>) => {
    asked.push({ op: name, ...said });
    await meanwhile(ben, asked.length);
    await hub.settle();
    const without = String(said.text).replace(/ {2}Amp b.*;\r?\n/, "");
    return { text: without.replace(/ {2}connect\(a\.y, b\.u\);\r?\n/, "") };
  };
  const draw = (how?: "typed") =>
    drawLive({ op } as unknown as OmcCalls, ada, "/lab/Rig.mo", "Rig", { exprs: ["deleteComponent(b, Rig)"] }, how);
  return { hub, ada, ben, asked, draw, file: () => hub.text("Rig.mo") };
}
const type = (live: LiveText, after: string, insert: string) =>
  live.dispatch({ changes: { from: live.state().doc.toString().indexOf(after) + after.length, insert } });
const DRAWN = RIG.replace("  Amp b;\n", "").replace("  connect(a.y, b.u);\n", "");

test("a drawing is one step of the one who drew, and what stands between its places is nobody's change", async () => {
  const { hub, ada, ben, asked, draw, file } = await furuta();
  await draw();
  await hub.settle();
  assert.deepEqual(asked, [
    { op: "draw", path: "/lab/Rig.mo", model: "Rig", text: RIG, edit: { exprs: ["deleteComponent(b, Rig)"] } },
  ]);
  assert.equal(file(), DRAWN);
  assert.deepEqual([ada.canUndoDraw(), ada.canRedoDraw(), ben.canUndoDraw()], [true, false, false]);

  // Ben writes between the two places it changed, and Ada's undo leaves that
  type(ben, "x = time", " + 1");
  await hub.settle();
  assert.equal(ada.undoDraw(), true);
  await hub.settle();
  assert.equal(file(), RIG.replace("x = time", "x = time + 1"));
  assert.deepEqual([ada.canUndoDraw(), ada.canRedoDraw()], [false, true]);
});

test("a file's own line ends and its byte order mark stay", async () => {
  const written = `\ufeff${RIG.replaceAll("\n", "\r\n")}`;
  const { hub, ada, draw, file } = await furuta(written);
  await draw();
  await hub.settle();
  assert.equal(file(), `\ufeff${DRAWN.replaceAll("\n", "\r\n")}`);
  ada.undoDraw();
  await hub.settle();
  assert.equal(file(), written);
});

test("what another person types on other lines while the server answers stays", async () => {
  const { hub, ada, asked, draw, file } = await furuta(RIG, (ben) => {
    type(ben, "model Rig", ' "the rig"');
    type(ben, "Real x", ' "Ben was here"');
  });
  await draw();
  await hub.settle();
  const typed = (text: string) =>
    text.replace("model Rig", 'model Rig "the rig"').replace("Real x", 'Real x "Ben was here"');
  assert.equal(asked.length, 1);
  assert.equal(file(), typed(DRAWN));
  ada.undoDraw();
  await hub.settle();
  assert.equal(file(), typed(RIG));
});

test("what the diagram doesn't show, as an icon, is a step of the text's history and none of the diagram's", async () => {
  const written = RIG.replaceAll("\n", "\r\n");
  const { hub, ada, draw, file } = await furuta(written);
  type(ada, "Real x", " = 1");
  await draw("typed");
  await hub.settle();
  const typed = (text: string) => text.replace("Real x", "Real x = 1");
  assert.equal(file(), typed(DRAWN).replaceAll("\n", "\r\n"));
  assert.deepEqual([ada.canUndoDraw(), ada.canRedoDraw(), undoDepth(ada.state())], [false, false, 2]);
  // Ctrl Z in the Text view: the drawing alone
  undo({ state: ada.state(), dispatch: (tr) => ada.dispatch(tr) });
  await hub.settle();
  assert.equal(file(), typed(RIG).replaceAll("\n", "\r\n"));
});

test("on the same lines the drawing is asked for again, with what was typed", async () => {
  const { hub, asked, draw, file } = await furuta(RIG, (ben, turn) => {
    if (turn === 1) type(ben, "Amp b", "(k = 3)");
  });
  await draw();
  await hub.settle();
  assert.equal(asked.length, 2);
  assert.match(String(asked[1].text), /Amp b\(k = 3\);/);
  assert.equal(file(), DRAWN);
});

test("while somebody keeps changing those lines nothing is drawn, and it says so", async () => {
  const { hub, ada, asked, draw, file } = await furuta(RIG, (ben, turn) => type(ben, "Amp b", `${turn}`));
  await assert.rejects(draw, /somebody else is changing the same lines/);
  await hub.settle();
  assert.equal(asked.length, 3);
  assert.equal(file(), RIG.replace("Amp b", "Amp b321"));
  assert.equal(ada.canUndoDraw(), false);
});

test("a drawing whose lines somebody changed is not taken back, and is no step any more", async () => {
  const { hub, ada, ben, draw, file } = await furuta();
  await draw();
  await hub.settle();
  assert.equal(ada.undoDraw(), true);
  type(ada, "Amp a(k = 2", "2");
  await hub.settle();
  ada.draw({ from: RIG.indexOf("Amp a"), to: RIG.indexOf("Amp a") + 5, insert: "Amp c" });
  await hub.settle();
  type(ben, "Amp c", "c");
  await hub.settle();
  const now = file();
  assert.equal(ada.canUndoDraw(), true);
  assert.equal(ada.undoDraw(), false);
  await hub.settle();
  assert.equal(file(), now);
  assert.equal(ada.canUndoDraw(), false);
});
