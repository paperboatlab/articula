// The files the window tells the Launcher it hasn't saved, and the save it gives it (window.paperboatWindow.unsaved,
// stood in for): the built page over a stand-in server, and a shared hub's live texts in test/pages/unsaved.page.tsx.
// Needs a Chrome or Chromium, and the built page (npm run build) for the first; skipped without.
import assert from "node:assert/strict";
import { test } from "node:test";
import type { Page, WebSocketRoute } from "playwright-core";
import { buildPage, dist, launch, skipBuilt, skipPage, tempDir } from "./browser.ts";
import type { UnsavedPage } from "./pages/unsaved.page.tsx";
import { HELD, openTank, reply, TANK } from "./tank.ts";

type Stand = {
  names: string[];
  save: () => Promise<void>;
  /** What the window held as it was let go. */
  left?: { names: string[]; asks: boolean };
  leave: (go: () => void) => void;
  paperboatWindow: object;
};

type Shared = { unsavedPage: UnsavedPage };

/** A Paperboat window as the Launcher makes one, what the page tells it kept. */
function paperboatWindow() {
  const w = window as unknown as Stand;
  w.names = [];
  w.paperboatWindow = {
    platform: "linux",
    minimize() {},
    toggleMaximize() {},
    close() {},
    onMaximized: () => () => {},
    showHubs() {},
    onLeave: (ask: (go: () => void) => void) => {
      w.leave = ask;
      return () => {};
    },
    onCloseHub: () => () => {},
    unsaved: (names: string[], save?: () => Promise<void>) => {
      w.names = names;
      if (save) w.save = save;
    },
  };
}

const names = (page: Page) => page.evaluate(() => (window as unknown as Stand).names);
/** The window is told of these files and no others. */
const told = (page: Page, files: string[]) =>
  page
    .waitForFunction((want) => JSON.stringify((window as unknown as Stand).names) === want, JSON.stringify(files))
    .catch(async () => assert.deepEqual(await names(page), files));
/** Save, as the Launcher's question has the page do it: "" once saved, else why not. */
const save = (page: Page) =>
  page.evaluate(() =>
    (window as unknown as Stand).save().then(
      () => "",
      (e: Error) => e.message,
    ),
  );
/** The page asks before it is left (a browser tab closed, a reload). */
const asks = (page: Page) =>
  page.evaluate(() => {
    const e = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(e);
    return e.defaultPrevented;
  });

test("the window names the model's file while it isn't saved, saves it from the Launcher's question or says why not", {
  skip: skipBuilt,
  timeout: 120_000,
}, async (t) => {
  const browser = await launch();
  t.after(() => browser.close()); // also when the test ran out of time
  const page = await browser.newPage();
  let ws: WebSocketRoute | undefined,
    refuse = false,
    text = TANK;
  await page.addInitScript(paperboatWindow);
  await openTank(
    page,
    dist,
    (m: { id: number; op: string; expr?: string; content?: string }) => {
      if (m.op === "save" && refuse) {
        ws!.send(JSON.stringify({ id: m.id, ok: false, error: "cannot write /w/Tank.mo: the file is read-only" }));
        return HELD;
      }
      if (m.op === "save") text = m.content ?? text;
      if (m.op === "read_file") return { text };
      // the check that follows a save of the text
      if (m.op === "check_model") return { reply: "true", equations: 1, unknowns: 1, messages: [] };
      return reply(m);
    },
    "",
    (socket) => (ws ??= socket), // the first: a later one asks aside
  );
  assert.deepEqual(await names(page), []);
  await page.getByRole("radio", { name: "Text", exact: true }).click();
  const editor = page.getByRole("textbox", { name: "Modelica source editor" });
  const type = async (words: string) => {
    await editor.click();
    await page.keyboard.press("ControlOrMeta+End");
    await page.keyboard.type(words);
  };
  await type("// decay");
  await told(page, ["Tank.mo"]);
  assert.equal(await asks(page), true);

  refuse = true;
  assert.equal(await save(page), "cannot write /w/Tank.mo: the file is read-only");
  assert.deepEqual(await names(page), ["Tank.mo"]);
  assert.doesNotMatch(text, /decay/);
  refuse = false;
  assert.equal(await save(page), "");
  assert.match(text, /decay/);
  await told(page, []);
  assert.equal(await asks(page), false);

  // Don't save before the window goes elsewhere: given up, so nothing is named, and at once
  await type("// again");
  await told(page, ["Tank.mo"]);
  await page.evaluate(() => {
    const w = window as unknown as Stand;
    w.leave(() => {
      const e = new Event("beforeunload", { cancelable: true });
      window.dispatchEvent(e);
      w.left = { names: w.names, asks: e.defaultPrevented };
    });
  });
  await page
    .getByRole("dialog", { name: "Save changes to Tank.mo?" })
    .getByRole("button", { name: "Don't save" })
    .click();
  assert.deepEqual(await page.evaluate(() => (window as unknown as Stand).left), { names: [], asks: false });
  // the window didn't go after all: what is unsaved is named again
  await told(page, ["Tank.mo"]);
  assert.equal(await asks(page), true);
});

test("a shared hub's window names every file it wrote in that the host hasn't written, and saves them all", {
  skip: skipPage,
  timeout: 120_000,
}, async (t) => {
  const browser = await launch();
  t.after(() => browser.close());
  const page = await browser.newPage();
  await page.goto(await buildPage("unsaved", tempDir("articula-unsaved-")));
  await page.waitForFunction(() => "unsavedPage" in window);
  /** Runs `name` of the page's `window.unsavedPage` with `args`. */
  const run = <K extends "join" | "show" | "type" | "peer">(name: K, ...args: Parameters<UnsavedPage[K]>) =>
    page.evaluate(([name, args]) => (window as unknown as Shared).unsavedPage[name](...(args as [string, string])), [
      name,
      args,
    ] as const);
  /** Has the hub in memory `name` a file. */
  const host = (name: "held" | "refuse", path: string, why?: string) =>
    page.evaluate(([name, path, why]) => (window as unknown as Shared).unsavedPage.hub[name](path!, why), [
      name,
      path,
      why,
    ] as const);
  const settle = () => page.evaluate(() => (window as unknown as Shared).unsavedPage.hub.settle());
  const textOf = (path: string) =>
    page.evaluate((path) => (window as unknown as Shared).unsavedPage.hub.text(path), path);
  // open, not yet joined: nothing of this window's is in them
  for (const path of ["Tank.mo", "plant/Pipe.mo", "Valve.mo"]) await run("join", path);
  assert.deepEqual(await names(page), []);
  await settle();
  // somebody else's words that the host can't write are theirs
  await run("peer", "Valve.mo", "// Jonas\n");
  await settle();
  await host("held", "Valve.mo", "the disk is full");
  await settle();
  assert.deepEqual(await names(page), []);

  await run("type", "plant/Pipe.mo", "// mine\n");
  await told(page, ["Pipe.mo"]);
  await run("show", "Tank.mo");
  await told(page, ["Tank.mo", "Pipe.mo"]);
  // the shown model's file is named once, also while its live text waits
  await run("type", "Tank.mo", "// mine too\n");
  await told(page, ["Tank.mo", "Pipe.mo"]);
  assert.equal(await asks(page), true);

  await host("refuse", "plant/Pipe.mo", "the disk is full");
  assert.equal(await save(page), "the disk is full");
  assert.ok((await names(page)).includes("Pipe.mo"));
  await host("refuse", "plant/Pipe.mo");
  assert.equal(await save(page), "");
  await settle();
  await run("show", undefined);
  await told(page, []);
  assert.equal(await asks(page), false);
  assert.equal(await textOf("plant/Pipe.mo"), "// mine\nmodel M\nend M;\n");
  assert.equal(await textOf("Tank.mo"), "// mine too\nmodel M\nend M;\n");
});

test("a shared hub's window saves although somebody else's words reach the hub while its own are on their way", {
  skip: skipPage,
  timeout: 60_000,
}, async (t) => {
  const browser = await launch();
  t.after(() => browser.close());
  const page = await browser.newPage();
  await page.goto(await buildPage("unsaved", tempDir("articula-unsaved-")));
  await page.waitForFunction(() => "unsavedPage" in window);
  await page.evaluate(async () => {
    const { unsavedPage } = window as unknown as Shared;
    unsavedPage.join("Tank.mo");
    await unsavedPage.hub.settle();
    unsavedPage.type("Tank.mo", "// mine\n");
    unsavedPage.overtake("Tank.mo", "// Jonas\n");
  });
  await told(page, ["Tank.mo"]);
  assert.equal(await save(page), ""); // the hub has this window's words: the newer ones are no failure
  const text = await page.evaluate(async () => {
    const { hub } = (window as unknown as Shared).unsavedPage;
    await hub.settle();
    return hub.text("Tank.mo");
  });
  assert.match(text, /\/\/ mine/);
  assert.match(text, /\/\/ Jonas/);
});
