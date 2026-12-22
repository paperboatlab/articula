// End to end in a browser, two made-up hubs that each hold a model Tank: a window on alpha's Tank with unsaved work
// while another window opens beta. Nothing of the window's reaches beta's file, it keeps its work and says why, and
// once alpha is open again it saves it into alpha's: a diagram's change, an icon's drawing, the Text view's typing, and
// a save on its way as the hub changes. Needs the built page (npm run build), the built server (npm run build:server),
// omc (paperboat's omc runtime) and a Chrome or Chromium; skipped without. PB_SHOTS=<dir> keeps the window's card.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import type { Page } from "playwright-core";
import { CTRL, shot, skipServer, startApp, tempDir } from "./browser.ts";

const skip = skipServer("hubSwitch.test.ts", { omc: true });
const KEY = CTRL === "Ctrl" ? "Control" : "Meta";

const tank = (hub: string) => `model Tank "Tank of ${hub}"
  Modelica.Blocks.Sources.Constant c(k = 1) annotation(Placement(transformation(extent = {{-10, -10}, {10, 10}})));
end Tank;
`;

/** Two hubs, alpha and beta, known to paperboat, each with its own Tank. */
function hubs(tmp: string) {
  const hub = (name: string) => {
    const dir = path.join(tmp, name);
    fs.mkdirSync(path.join(dir, ".paperboat"), { recursive: true });
    fs.writeFileSync(path.join(dir, ".paperboat", "hub.toml"), `id = "h_${name}"\nname = "${name}"\nschema = 3\n`);
    fs.writeFileSync(path.join(dir, "Tank.mo"), tank(name));
    const added = spawnSync("paperboat", ["hub", "add", dir], { encoding: "utf8" });
    assert.equal(added.status, 0, added.stderr);
    return dir;
  };
  const [alpha, beta] = [hub("alpha"), hub("beta")];
  return {
    alpha,
    beta,
    read: (dir: string) => fs.readFileSync(path.join(dir, "Tank.mo"), "utf8"),
  };
}

/** The server on alpha's Tank and a window on it (`init` runs in its page first). A sandbox has no Modelica library
 *  package: "Not now" to its offer. */
async function start(h: ReturnType<typeof hubs>, tmp: string, init?: () => void) {
  const app = await startApp(path.join(h.alpha, "Tank.mo"), tmp, { go: false });
  await otherWindow(app.port, { op: "packages", action: "msl-answer", answer: "not-now" });
  if (init) await app.page.addInitScript(init);
  await app.page.goto(app.url);
  return app;
}

/** What a test keeps of the Launcher's side of a Paperboat window. */
type Launcher = {
  asked: (string | undefined)[];
  left: boolean;
  leave: (go: () => void) => void;
  closeHub: () => void;
};

/** A Paperboat window as the Launcher makes one, its Hubs window's side kept for the test. */
function paperboatWindow() {
  const w = window as unknown as Launcher & { paperboatWindow: object };
  w.asked = [];
  w.left = false;
  w.paperboatWindow = {
    platform: "linux",
    minimize() {},
    toggleMaximize() {},
    close() {},
    onMaximized: () => () => {},
    showHubs: (folder?: string) => w.asked.push(folder),
    onLeave: (ask: (go: () => void) => void) => {
      w.leave = ask;
      return () => {};
    },
    onCloseHub: (run: () => void) => {
      w.closeHub = run;
      return () => {};
    },
  };
}

/** What another window asks of the server, on a connection of its own: its answer. */
async function otherWindow(port: number, message: Record<string, unknown>) {
  const ws = new WebSocket(`ws://127.0.0.1:${port}`);
  await new Promise((ok, no) => {
    ws.onopen = ok;
    ws.onerror = no;
  });
  const reply = await new Promise<{ ok: boolean; error?: string }>((ok) => {
    ws.onmessage = (m) => {
      const r = JSON.parse(String(m.data));
      if (r.id === 1 && "ok" in r) ok(r); // not `open`'s progress
    };
    ws.send(JSON.stringify({ ...message, id: 1 }));
  });
  ws.close();
  assert.ok(reply.ok, reply.error);
}

const marked = async (page: Page) => (await page.title()).startsWith("● ");
const unmarked = (page: Page) =>
  page.waitForFunction(() => !document.title.startsWith("● "), undefined, { timeout: 60_000 });
const card = (page: Page) => page.getByRole("dialog", { name: "Your changes to Tank.mo aren't saved" });
const shown = (page: Page) => page.getByRole("main", { name: "Tank" }).waitFor({ timeout: 120_000 });
const view = (page: Page, name: string) => page.getByRole("radio", { name, exact: true }).click();

/** The diagram's Constant given `k`. */
async function setK(page: Page, k: string) {
  await view(page, "Diagram");
  await page.locator('.react-flow__node[data-id="c"]').click();
  const field = page.getByRole("dialog", { name: "c parameters" }).getByLabel("c.k", { exact: true });
  await field.fill(k);
  await field.press("Enter");
  await page.waitForFunction(() => document.title.startsWith("● "), undefined, { timeout: 60_000 });
  await page.keyboard.press("Escape");
}

/** A rectangle drawn on the model's icon. */
async function drawOnIcon(page: Page) {
  await view(page, "Icon");
  await page.getByRole("button", { name: "rect", exact: true }).click();
  const stage = (await page.locator(".icon-stage").boundingBox())!;
  await page.mouse.move(stage.x + stage.width * 0.2, stage.y + stage.height * 0.2);
  await page.mouse.down();
  await page.mouse.move(stage.x + stage.width * 0.4, stage.y + stage.height * 0.4, { steps: 4 });
  await page.mouse.up();
  await page.locator('[aria-label="Layers"] > .item-row').first().waitFor();
}

test("a window with an unsaved diagram and icon keeps them through another window's hub, and saves them in its own", {
  skip,
  timeout: 400_000,
}, async () => {
  const tmp = tempDir("articula-hubs-");
  const h = hubs(tmp);
  const { page, port, url, close } = await start(h, tmp);
  try {
    await shown(page);
    await setK(page, "3");
    await drawOnIcon(page);

    await otherWindow(port, { op: "open_folder", path: h.beta });
    await otherWindow(port, { op: "open", file: path.join(h.beta, "Tank.mo") });
    await page.waitForTimeout(1500);
    await page.keyboard.press(`${KEY}+s`);
    await page.waitForTimeout(1500);
    assert.equal(h.read(h.beta), tank("beta"), "nothing of the window's in beta's Tank");
    assert.equal(h.read(h.alpha), tank("alpha"));
    await card(page).waitFor();
    assert.match(await card(page).innerText(), /opened the hub beta, and all Articula windows share one hub/);
    assert.ok(await marked(page));
    await shot(page, "another-hub");

    // a window opened now is beta's, and has nothing unsaved: it follows alpha when this one opens it again
    const second = await page.context().newPage();
    await second.goto(url);
    await second.getByRole("tab", { name: "Files" }).click();
    await second.locator(".side-files").getByText("Tank", { exact: true }).click();
    await shown(second);
    await card(page).getByRole("button", { name: "Go back to alpha" }).click();
    await card(page).waitFor({ state: "detached", timeout: 60_000 });
    await second.locator(".stage").getByText("c", { exact: true }).first().waitFor({ timeout: 120_000 });
    assert.equal(await card(second).count(), 0);

    assert.ok(await marked(page), "still unsaved");
    await page.keyboard.press(`${KEY}+s`);
    await unmarked(page);
    assert.match(h.read(h.alpha), /k = 3/);
    assert.match(h.read(h.alpha), /Rectangle/);
    assert.match(h.read(h.alpha), /Tank of alpha/);
    assert.equal(h.read(h.beta), tank("beta"));
  } finally {
    await close();
  }
});

test("typing in the Text view is kept through another hub, and lands in its own", {
  skip,
  timeout: 400_000,
}, async () => {
  const tmp = tempDir("articula-hubs-text-");
  const h = hubs(tmp);
  const { page, port, close } = await start(h, tmp);
  try {
    await shown(page);
    await view(page, "Text");
    const code = page.locator(".stage-text .cm-content");
    await code.click();
    await page.keyboard.press(`${KEY}+End`);
    await page.keyboard.type("// typed in alpha");
    await otherWindow(port, { op: "open_folder", path: h.beta });
    await card(page).waitFor({ timeout: 60_000 });
    await page.keyboard.press(`${KEY}+s`);
    await page.waitForTimeout(1500);
    assert.equal(h.read(h.beta), tank("beta"));
    assert.equal(h.read(h.alpha), tank("alpha"));

    // alpha opened again from the other window
    await otherWindow(port, { op: "open_folder", path: h.alpha });
    await card(page).waitFor({ state: "detached", timeout: 60_000 });
    await code.click();
    await page.keyboard.press(`${KEY}+s`);
    await unmarked(page);
    assert.match(h.read(h.alpha), /\/\/ typed in alpha/);
    assert.equal(h.read(h.beta), tank("beta"));
  } finally {
    await close();
  }
});

test("a hub switched while a save is on its way: the save is its own hub's, whole or not at all", {
  skip,
  timeout: 400_000,
}, async () => {
  const tmp = tempDir("articula-hubs-save-");
  const h = hubs(tmp);
  const { page, port, close } = await start(h, tmp);
  try {
    await shown(page);
    await setK(page, "5");
    await page.keyboard.press(`${KEY}+s`);
    await otherWindow(port, { op: "open_folder", path: h.beta });
    await otherWindow(port, { op: "open", file: path.join(h.beta, "Tank.mo") });
    await page.waitForTimeout(3000);
    assert.equal(h.read(h.beta), tank("beta"), "nothing of alpha's save in beta");
    if (!/k = 5/.test(h.read(h.alpha))) {
      assert.equal(h.read(h.alpha), tank("alpha"), "not written by half");
      await card(page).getByRole("button", { name: "Go back to alpha" }).click();
      await card(page).waitFor({ state: "detached", timeout: 60_000 });
      await page.keyboard.press(`${KEY}+s`);
      await unmarked(page);
      assert.match(h.read(h.alpha), /k = 5/);
    }
    assert.equal(h.read(h.beta), tank("beta"));
  } finally {
    await close();
  }
});

test("the hub's key asks the Launcher for its Hubs window, and unsaved work is asked about before the window goes", {
  skip,
  timeout: 400_000,
}, async () => {
  const tmp = tempDir("articula-hubs-window-");
  const h = hubs(tmp);
  const { page, close } = await start(h, tmp, paperboatWindow);
  const launcher = () =>
    page.evaluate(() => {
      const { asked, left } = window as unknown as Launcher;
      return { asked, left };
    });
  const question = page.getByRole("dialog", { name: "Save changes to Tank.mo?" });
  const goElsewhere = () =>
    page.evaluate(() => {
      const w = window as unknown as Launcher;
      w.leave(() => (w.left = true));
    });
  try {
    await shown(page);
    await page.getByRole("button", { name: "Hub: alpha · switch or close", exact: true }).click();
    assert.deepEqual((await launcher()).asked, [h.alpha]);
    assert.equal(await page.getByRole("dialog").count(), 0, "the page draws no window of its own");

    await setK(page, "3");
    await goElsewhere();
    await question.getByText("Closing the hub closes Tank.mo.").waitFor();
    await question.getByRole("button", { name: "Cancel" }).click();
    assert.equal((await launcher()).left, false);
    await goElsewhere();
    await question.getByRole("button", { name: "Save", exact: true }).click();
    await page.waitForFunction(() => (window as unknown as Launcher).left);
    assert.match(h.read(h.alpha), /k = 3/);

    await setK(page, "5");
    await page.evaluate(() => (window as unknown as Launcher).closeHub());
    await question.getByRole("button", { name: "Don't save" }).click();
    await page.getByRole("button", { name: "Connect to a hub…" }).click();
    assert.equal((await launcher()).asked.length, 2);
    assert.match(h.read(h.alpha), /k = 3/, "not saved");
  } finally {
    await close();
  }
});
