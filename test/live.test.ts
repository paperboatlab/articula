// The live text of a shared hub (src/live/) over an in-memory hub: two windows of one file, their two histories each,
// and what a drawing does when somebody else has changed its lines.
import assert from "node:assert/strict";
import { test } from "node:test";
import { undo, undoDepth } from "@codemirror/commands";
import type { EditorState } from "@codemirror/state";
import { inHub, inSharedHub } from "../src/live/hub.ts";
import { leaveLive, refused, resumeLive, showLive, unwritten } from "../src/live/open.ts";
import { closeLive, connectWith, type LiveText, openLive } from "../src/live/types.ts";
import { liveText } from "../src/live/liveText.ts";
import { memoryHub } from "./pages/liveMemory.ts";

const FILE = "Arm.mo";
const MODEL = [
  "model Arm",
  "  Motor motor annotation(Placement(x=10));",
  "  Sensor angle annotation(Placement(x=20));",
  "equation",
  "  connect(motor.flange, angle.flange);",
  "end Arm;",
  "",
].join("\n");

async function two(text = MODEL) {
  const hub = memoryHub({ [FILE]: text });
  const a = liveText(FILE, hub.window(FILE, "Mira", 1)),
    b = liveText(FILE, hub.window(FILE, "Jonas", 4));
  await hub.settle();
  return { hub, a, b };
}
/** Replaces the first `old` in a window's text, as a change for dispatch or draw. */
const swap = (live: LiveText, old: string, insert: string) => {
  const from = live.state().doc.toString().indexOf(old);
  assert.ok(from >= 0, `"${old}" is in the text`);
  return { from, to: from + old.length, insert };
};
const doc = (live: LiveText) => live.state().doc.toString();
/** What this person's Ctrl Z in the text would leave. */
function textUndone(live: LiveText) {
  let after: EditorState | undefined;
  undo({ state: live.state(), dispatch: (tr) => (after = tr.state) });
  return after?.doc.toString();
}

test("typing and drawing reach the others, and each is in its own history only", async () => {
  const { hub, a, b } = await two();
  a.dispatch({ changes: swap(a, "equation", "  Gain gain;\nequation") });
  a.draw(swap(a, "x=10", "x=15"));
  await hub.settle();
  assert.equal(doc(b), doc(a));
  assert.equal(hub.text(FILE), doc(a));
  assert.match(doc(b), /x=15[\s\S]*Gain gain;/);
  assert.equal(undoDepth(a.state()), 1);
  assert.equal(undoDepth(b.state()), 0, "another's changes are no step of mine");
  assert.equal(b.undoDraw(), false);
  assert.equal(textUndone(a), MODEL.replace("x=10", "x=15"), "Ctrl Z in the text takes back the typing only");

  assert.equal(a.undoDraw(), true);
  await hub.settle();
  assert.match(doc(b), /x=10[\s\S]*Gain gain;/, "the drawing back, the typing kept");
  assert.equal(a.redoDraw(), true);
  await hub.settle();
  assert.match(doc(b), /x=15/);
  assert.equal(a.redoDraw(), false);
});

test("a drawing is taken back around another's edits of other lines", async () => {
  const { hub, a, b } = await two();
  a.draw(swap(a, "x=20", "x=25"));
  await hub.settle();
  // lines right above and below the drawn one, and lines added next to it
  b.dispatch({ changes: swap(b, "x=10", "x=11") });
  b.dispatch({ changes: swap(b, "equation", "  Real speed;\nequation") });
  b.dispatch({ changes: swap(b, "  Sensor", "  Real torque;\n  Sensor") });
  await hub.settle();
  assert.equal(a.undoDraw(), true);
  await hub.settle();
  const expected = MODEL.replace("x=10", "x=11")
    .replace("  Sensor", "  Real torque;\n  Sensor")
    .replace("equation", "  Real speed;\nequation");
  assert.equal(doc(a), expected);
  assert.equal(doc(b), expected);
});

test("lines added and removed by a drawing go and come back", async () => {
  const { hub, a, b } = await two();
  const connect = "  connect(motor.flange, angle.flange);\n";
  a.draw({ ...swap(a, "equation\n", "  Gain gain;\nequation\n") });
  a.draw(swap(a, connect, ""));
  await hub.settle();
  b.dispatch({ changes: swap(b, "model Arm", 'model Arm "with a gain"') });
  await hub.settle();
  assert.equal(a.undoDraw(), true);
  assert.equal(a.undoDraw(), true);
  await hub.settle();
  assert.equal(doc(b), MODEL.replace("model Arm", 'model Arm "with a gain"'));
  assert.equal(a.redoDraw(), true);
  assert.equal(a.redoDraw(), true);
  await hub.settle();
  assert.match(doc(b), /Gain gain;/);
  assert.ok(!doc(b).includes(connect));
});

test("a drawing that leaves its lines as they were is passed over", async () => {
  const { hub, a } = await two();
  a.draw(swap(a, "x=10", "x=15"));
  a.draw(swap(a, "x=20", "x=20"));
  assert.equal(a.undoDraw(), true);
  await hub.settle();
  assert.equal(hub.text(FILE), MODEL);
  assert.equal(a.undoDraw(), false);
  a.dispatch({ changes: swap(a, "Arm;", "Arm; // end") });
  await hub.settle();
  assert.equal(hub.text(FILE), MODEL.replace("Arm;", "Arm; // end"));
});

test("a drawing whose line someone changed since stays, and the one before it is still taken back", async () => {
  for (const [old, insert] of [
    ["x=25", "x=26"], // inside the line
    ["  Sensor angle", "  Sensor tilt"],
    ["(Placement(x=25));", "(Placement(x=25)); // checked"], // at its end
    ["  Sensor angle", "/* old */   Sensor angle"], // at its start
    ["  Sensor angle annotation(Placement(x=25));\n", ""], // gone
  ]) {
    const { hub, a, b } = await two();
    a.draw(swap(a, "x=10", "x=15"));
    a.draw(swap(a, "x=20", "x=25"));
    await hub.settle();
    b.dispatch({ changes: swap(b, old, insert) });
    await hub.settle();
    const theirs = doc(b);
    assert.equal(a.undoDraw(), false, JSON.stringify(insert));
    await hub.settle();
    assert.equal(doc(a), theirs, "nothing happens");
    assert.equal(a.redoDraw(), false);
    assert.equal(doc(a), theirs);
    assert.equal(a.undoDraw(), true, "the older drawing is still within reach");
    await hub.settle();
    assert.equal(doc(b), theirs.replace("x=15", "x=10"));
  }
});

test("a removed line is not put back into a part someone has rewritten", async () => {
  const { hub, a, b } = await two();
  a.draw(swap(a, "  Sensor angle annotation(Placement(x=20));\n", ""));
  await hub.settle();
  b.dispatch({ changes: swap(b, "x=10));\nequation\n", "x=10));\n  Encoder angle;\nalgorithm\n") });
  b.dispatch({
    changes: swap(b, "  Motor motor annotation(Placement(x=10));\n  Encoder", "  Drive drive;\n  Encoder"),
  });
  await hub.settle();
  const theirs = doc(b);
  assert.equal(a.undoDraw(), false);
  assert.equal(doc(a), theirs);
});

test("a file read anew from the disk starts both histories again; line ends stay the file's", async () => {
  const { hub, a } = await two(MODEL.replaceAll("\n", "\r\n"));
  a.draw(swap(a, "x=10", "x=15"));
  a.dispatch({ changes: swap(a, "Arm;", "Arm; // end") });
  assert.match(a.text(), /x=15\)\);\r\n/);
  await hub.settle();
  hub.replace(FILE, "model Other\nend Other;\n");
  await hub.settle();
  assert.equal(doc(a), "model Other\nend Other;\n");
  assert.equal(undoDepth(a.state()), 0);
  assert.equal(a.undoDraw(), false);
});

test("a drawing taken back brings back the line ends it had", async () => {
  const mixed = "model Arm\r\n  Motor motor;\n  Sensor angle;\r\n  Real x;\nequation\nend Arm;\r\n";
  const { hub, a, b } = await two(mixed);
  const same = () => assert.deepEqual([a.text(), b.text()], [hub.text(FILE), hub.text(FILE)]);
  // a line written again keeps its end; lines taken out and put in
  a.draw(swap(a, "Sensor angle;", "Sensor tilt;"));
  a.draw(swap(a, "  Motor motor;\n  Sensor tilt;\n", ""));
  a.draw(swap(a, "equation\n", "  Gain g;\n  Gain h;\nequation\n"));
  await hub.settle();
  const drawn = hub.text(FILE);
  assert.equal(drawn, "model Arm\r\n  Real x;\n  Gain g;\r\n  Gain h;\r\nequation\nend Arm;\r\n");
  b.dispatch({ changes: swap(b, "model Arm", 'model Arm "x"') });
  await hub.settle();
  for (let i = 0; i < 3; i++) assert.equal(a.undoDraw(), true);
  await hub.settle();
  assert.equal(hub.text(FILE), mixed.replace("model Arm", 'model Arm "x"'));
  same();
  for (let i = 0; i < 3; i++) assert.equal(a.redoDraw(), true);
  await hub.settle();
  assert.equal(hub.text(FILE), drawn.replace("model Arm", 'model Arm "x"'));
  same();
});

test("presence goes out with the file's position and comes in for this file only", async () => {
  const { hub, a, b } = await two();
  const heard: Record<string, unknown>[] = [];
  const stop = b.presence.listenPresence((frame) => frame && heard.push(frame));
  assert.equal(a.presence.publish({ canvas: { model: "Arm", view: "diagram", point: [1, 2], selected: [] } }), true);
  await hub.settle();
  assert.equal(heard.length, 1);
  assert.equal(heard[0].path, FILE);
  assert.equal(heard[0].name, "Mira");
  assert.equal(typeof heard[0].version, "number");
  stop();
});

test("openLive keeps one live text per file, which takes no edits before it has joined", async () => {
  const hub = memoryHub({ [FILE]: MODEL });
  let connected = 0;
  connectWith((path) => {
    connected++;
    return hub.window(path);
  });
  const live = openLive(FILE);
  assert.equal(openLive(FILE), live);
  assert.equal(connected, 1);
  live.draw({ from: 0, insert: "x" });
  live.dispatch({ changes: { from: 0, insert: "y" } });
  assert.equal(live.status().joined, false);
  let heard = 0;
  live.subscribe(() => heard++);
  await hub.settle();
  assert.ok(heard > 0);
  assert.equal(doc(live), MODEL);
  assert.equal(hub.text(FILE), MODEL);
  closeLive(FILE);
  assert.notEqual(openLive(FILE), live);
  closeLive(FILE);
});

test("signed in again, the window's texts go on with what was typed; one that was let in all along stays as it is", async () => {
  const files = [FILE, "Sensor.mo"];
  const hub = memoryHub(Object.fromEntries(files.map((name) => [name, MODEL])));
  const resumed: string[] = [];
  let signOut = () => {};
  connectWith((path) => {
    const link = hub.window(path);
    return {
      ...link,
      onRevoked: (fn) => {
        if (path === FILE) signOut = fn;
      },
      resume: (actor) => {
        resumed.push(`${path} as ${actor}`);
        link.session.again();
      },
    };
  });
  const [arm, sensor] = files.map((name) => showLive(name));
  await hub.settle();
  assert.equal(refused(), false);
  signOut();
  arm.dispatch({ changes: { from: 0, insert: "// typed as the access ended\n" } });
  assert.deepEqual([arm.revoked(), sensor.revoked(), refused()], [true, false, true]);
  let heard = 0;
  arm.subscribe(() => heard++);
  resumeLive("ada-2");
  await hub.settle();
  assert.deepEqual([arm.revoked(), refused(), heard > 0], [false, false, true]);
  assert.deepEqual(resumed, [`${FILE} as ada-2`]);
  assert.equal(hub.text(FILE), `// typed as the access ended\n${MODEL}`);
  assert.equal(arm.status().head, "saved");
  for (const name of files) closeLive(name);
});

test("a shared hub's page is told by its address, and its hidden and outside files have no live text", () => {
  assert.deepEqual(["/h/ab-12/", "/", "/h/ab-12", "/articula/h/x/"].map(inSharedHub), [true, false, false, false]);
  assert.equal(inHub("/Furuta Lab", "/Furuta Lab/plant/Arm.mo"), "plant/Arm.mo");
  for (const file of ["/Furuta Lab/.paperboat/A.mo", "/Furuta Lab 2/A.mo", "/usr/share/Modelica/A.mo"])
    assert.equal(inHub("/Furuta Lab", file), undefined);
});

test("files the window left stay connected a few at a time, never one with words still to write", async () => {
  const names = ["A.mo", "B.mo", "C.mo", "D.mo"];
  const hub = memoryHub(Object.fromEntries(names.map((name) => [name, "model M\nend M;\n"])));
  const made: string[] = [],
    closed: string[] = [];
  connectWith((path) => {
    made.push(path);
    const link = hub.window(path);
    return { ...link, close: () => (closed.push(path), link.close()) };
  });
  const a = showLive("A.mo");
  await hub.settle();
  assert.deepEqual(unwritten(), []);
  hub.hush("A.mo");
  a.dispatch({ changes: { from: 0, insert: "// typed\n" } });
  await hub.settle();
  assert.deepEqual(
    unwritten().map((live) => live.path),
    ["A.mo"],
  );
  /** The window shows `to` instead of `from`. */
  const show = async (from: string, to?: string) => {
    if (to) showLive(to);
    const gone = leaveLive(from);
    await hub.settle();
    await gone;
  };
  await show("A.mo", "B.mo");
  await show("B.mo", "C.mo");
  await show("C.mo", "D.mo");
  assert.deepEqual(closed, [], "A still has words; B and C are the two kept");
  await show("D.mo");
  assert.deepEqual(closed, ["B.mo"]);
  assert.equal(showLive("A.mo"), a, "A was never let go");
  assert.equal(made.length, 4);
  for (const name of names) closeLive(name);
});
