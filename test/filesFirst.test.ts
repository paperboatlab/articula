// A window's start: the server answers one message at a time, so the folder and its files are asked for before the hub
// list, omc's start and the Library's lookups. The last test needs the built page and server, omc (paperboat's omc
// runtime) and a Chrome or Chromium; it is skipped without them.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { OmcClient } from "../src/omc/omc.ts";
import { dist, launch, shot, skipBuilt, skipServer, startApp, tempDir } from "./browser.ts";
import { HELD, openTank, reply } from "./tank.ts";

const skip = skipServer("filesFirst.test.ts", { omc: true });

interface Asked {
  id: number;
  op: string;
}

class FakeSocket extends EventTarget {
  static last: FakeSocket;
  readonly sent: Asked[] = [];
  constructor(readonly url: string) {
    super();
    FakeSocket.last = this;
  }
  send(data: string) {
    this.sent.push(JSON.parse(data) as Asked);
  }
  answers(id: number, result: unknown) {
    this.dispatchEvent(new MessageEvent("message", { data: JSON.stringify({ id, ok: true, result }) }));
  }
  close() {}
}

test("what is asked ahead goes first and is kept for the first to ask, until the folder changes", async () => {
  const real = globalThis.WebSocket;
  (globalThis as { WebSocket: unknown }).WebSocket = FakeSocket;
  try {
    const omc = new OmcClient("ws://fake");
    const settled = () => new Promise((done) => setImmediate(done));
    omc.ahead("workspace", "tree");
    const hubs = omc.op("hubs");
    const socket = FakeSocket.last;
    const ops = () => socket.sent.map((m) => m.op);
    socket.dispatchEvent(new Event("open"));
    await settled();
    assert.deepEqual(ops(), ["workspace", "tree", "hubs"]);
    socket.answers(1, { kind: "folder", root: "/w" });
    socket.answers(2, { root: "/w", entries: [] });
    socket.answers(3, []);
    await hubs;

    // the window's first model is opened before the files are looked at: it is in the same folder, so they are kept
    const opened = omc.op("open");
    await settled();
    socket.answers(4, { file: null, model: null, workspace: { kind: "folder", root: "/w" } });
    await opened;
    assert.deepEqual(await omc.op("tree"), { root: "/w", entries: [] });
    assert.deepEqual(ops().slice(3), ["open"], "not asked a second time");
    void omc.op("tree").catch(() => {}); // kept once: the next one asks
    await settled();
    assert.deepEqual(ops().slice(4), ["tree"]);

    omc.ahead("tree");
    const switched = omc.op("open_folder", { path: "/elsewhere" });
    await settled();
    socket.answers(7, { kind: "folder", root: "/elsewhere" });
    await switched;
    void omc.op("tree").catch(() => {});
    await settled();
    assert.deepEqual(ops().slice(5), ["tree", "open_folder", "tree"], "of the folder left: asked again");
    omc.close();
  } finally {
    (globalThis as { WebSocket: unknown }).WebSocket = real;
  }
});

test("a folder that takes long to list holds no window back: it is drawn, and says that it opens", {
  skip: skipBuilt,
  timeout: 60_000,
}, async () => {
  const browser = await launch();
  try {
    const page = await browser.newPage();
    // as the server does: one answer after another, so nothing after the listing while the folder is walked (and with
    // settings that are yet to be moved from articula.toml, as on a machine's first start)
    let walking = false;
    const respond = (m: { op: string }) => ((walking ||= m.op === "tree") ? HELD : reply(m));
    await openTank(page, dist, respond, "", undefined, false);
    await page.locator(".win.studio").waitFor({ timeout: 10_000 });
    assert.ok(walking, "the listing is asked for");
  } finally {
    await browser.close();
  }
});

test("a window lists its folder's files before omc has started and before the hub list", {
  skip,
  timeout: 180_000,
}, async () => {
  const tmp = tempDir("articula-start-");
  const work = path.join(tmp, "work");
  fs.mkdirSync(work);
  fs.writeFileSync(
    path.join(work, "Tank.mo"),
    "model Tank\n  Real h(start = 1);\nequation\n  der(h) = -h;\nend Tank;\n",
  );
  const app = await startApp(work, tmp, { go: false });
  try {
    // what the window asks and hears on its own socket, in the order it goes over it
    const asked: Asked[] = [],
      heard: number[] = [];
    app.page.on("websocket", (ws) => {
      if (/\/events\b/.test(ws.url())) return; // an event stream is read over a socket too: its text is no answer
      ws.on("framesent", (f) => {
        const m = JSON.parse(String(f.payload)) as Asked;
        if (m.op && m.id) asked.push(m);
      });
      ws.on("framereceived", (f) => {
        const m = JSON.parse(String(f.payload)) as { id?: number; ok?: boolean };
        if (m.id && m.ok !== undefined) heard.push(m.id);
      });
    });
    /** Which answer it was, of all the window heard: -1 while there is none. */
    const answered = (op: string) => heard.indexOf(asked.find((m) => m.op === op)?.id ?? 0);
    await app.page.goto(app.url);
    // (an offer to install the Modelica Standard Library may lie over the window: the files are looked at, not clicked)
    await app.page.locator(".side-files").getByText("Tank", { exact: true }).waitFor({ timeout: 60_000 });
    const lists = asked.filter((m) => m.op === "tree").length; // from now on it looks again every few seconds
    await shot(app.page, "files-first");
    const until = Date.now() + 120_000;
    while (answered("omc") < 0 || answered("hubs") < 0) {
      assert.ok(Date.now() < until, "omc never answered");
      await app.page.waitForTimeout(100);
    }
    const settings = ["settings", "config", "settings_write"]; // the window shows nothing without them
    const others = asked.map((m) => m.op).filter((op) => !settings.includes(op));
    assert.deepEqual(others.slice(0, 2), ["workspace", "tree"]);
    assert.ok(answered("tree") < answered("omc"), "the files waited for omc");
    assert.ok(answered("tree") < answered("hubs"), "the files waited for the hub list");
    assert.equal(lists, 1, "what the window shows is that first answer");
  } finally {
    await app.close();
  }
});
