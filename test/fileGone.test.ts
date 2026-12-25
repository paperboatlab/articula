// End to end in a browser: a window whose file goes keeps what it last read, whatever the person does, and says what
// helps: Restore and Save as…. Needs the built page (npm run build), the built server (npm run build:server), omc
// (paperboat's omc runtime) and a Chrome or Chromium; skipped without.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import type { Page } from "playwright-core";
import { opFrom, shot, skipServer, startApp, tempDir } from "./browser.ts";

const skip = skipServer("fileGone.test.ts", { omc: true });

const at = (x: number) => `annotation(Placement(transformation(extent = {{${x - 10}, -10}, {${x + 10}, 10}})))`;
const RIG = `// written by hand
model Rig
  Modelica.Blocks.Sources.Constant one(k = 1) ${at(-70)};
  Modelica.Blocks.Math.Gain c(k = 2) ${at(0)}; // the first
  Modelica.Blocks.Math.Gain d(k = 3) ${at(70)};
equation
  connect(c.y, d.u);
end Rig;
`;

const node = (page: Page, part: string) => page.locator(`.react-flow__node[data-id="${part}"]`);

async function until(what: string, right: () => Promise<boolean> | boolean) {
  for (let i = 0; i < 120; i++) {
    if (await right()) return;
    await new Promise((r) => setTimeout(r, 250));
  }
  assert.fail(what);
}

async function open(prefix: string) {
  const tmp = tempDir(prefix);
  const file = path.join(tmp, "work", "Rig.mo");
  fs.mkdirSync(path.dirname(file));
  fs.writeFileSync(file, RIG);
  const { page, port, close } = await startApp(file, tmp, { context: { acceptDownloads: true } });
  page.setDefaultTimeout(60_000);
  await node(page, "one").waitFor({ timeout: 120_000 });
  await page.waitForTimeout(1500); // the first layout settles
  const place = (part: string) => node(page, part).evaluate((n) => (n as HTMLElement).style.transform);
  /** The part one row down, as far as the diagram lets it go. */
  const drag = async (part: string) => {
    const box = (await node(page, part).boundingBox())!;
    await page.mouse.move(box.x + 14, box.y + 8);
    await page.mouse.down();
    await page.mouse.move(box.x + 14, box.y + 108, { steps: 8 });
    await page.mouse.up();
  };
  const banner = page.locator(".pb-banner").filter({ hasText: /trash|no longer there/ });
  const diagram = () => page.getByRole("radio", { name: "Diagram" }).click();
  const flat = async () => {
    await page.keyboard.press("ControlOrMeta+k");
    await page.keyboard.type("Show the flat model");
    await page.keyboard.press("Enter");
    const code = page.getByRole("textbox", { name: "Flat Modelica" });
    await code.getByText("class Rig").waitFor();
    return code;
  };
  return { page, port, close, file, place, drag, banner, flat, diagram };
}

test("a file moved to the trash by another window leaves what was read, and Restore brings it back", {
  skip,
  timeout: 300_000,
}, async () => {
  const { page, port, close, file, place, drag, banner, flat, diagram } = await open("articula-gone-");
  try {
    const text = await (await flat()).innerText();
    await diagram();
    const still = await place("one");
    await opFrom(page, port)("delete_class", { file });
    await banner.getByText("Moved to the trash").waitFor();
    for (const name of ["Restore", "Save as…", "Download copy"]) await banner.getByRole("button", { name }).waitFor();
    await shot(page, "gone-trash");

    // a first change is refused, and nothing on the canvas moves
    await drag("one");
    await page.waitForTimeout(2000);
    assert.equal(await place("one"), still);
    assert.equal(await page.locator(".react-flow__node").count(), 3);
    assert.equal((await page.title()).startsWith("●"), false, "nothing is unsaved");
    assert.equal(await (await flat()).innerText(), text, "the flat model keeps the last text it had");

    // Ctrl S is Save as: in a browser, a download of the text
    const down = page.waitForEvent("download");
    await page.keyboard.press("ControlOrMeta+s");
    assert.equal(fs.readFileSync(await (await down).path(), "utf8"), RIG);
    assert.ok(!fs.existsSync(file), "and nothing writes it back");

    await banner.getByRole("button", { name: "Restore" }).click();
    await banner.waitFor({ state: "detached" });
    assert.equal(fs.readFileSync(file, "utf8"), RIG);
    await diagram();
    await drag("one");
    await until("it can be changed again", async () => (await place("one")) !== still);
  } finally {
    await close();
  }
});

test("a file that another program removes leaves what was read, and its text can be saved", {
  skip,
  timeout: 300_000,
}, async () => {
  const { page, close, file, place, drag, banner } = await open("articula-gone-out-");
  try {
    const still = await place("one");
    fs.rmSync(file);
    await banner.getByText("This file is no longer there").waitFor();
    assert.equal(await banner.getByRole("button", { name: "Restore" }).count(), 0, "no trash has it");
    await drag("one");
    await page.waitForTimeout(2000);
    assert.equal(await place("one"), still);
    assert.equal(await page.locator(".react-flow__node").count(), 3);
    const down = page.waitForEvent("download");
    await banner.getByRole("button", { name: "Download copy" }).click();
    assert.equal(fs.readFileSync(await (await down).path(), "utf8"), RIG);
    // it comes back: the window goes on
    fs.writeFileSync(file, RIG);
    await banner.waitFor({ state: "detached" });
  } finally {
    await close();
  }
});

test("a model moved into a package and back takes a redo at once, though its file was looked for meanwhile", {
  skip,
  timeout: 300_000,
}, async () => {
  const { page, close, file, banner } = await open("articula-moved-back-");
  try {
    const work = path.dirname(file);
    fs.mkdirSync(path.join(work, "Dest"));
    fs.writeFileSync(path.join(work, "Dest/package.mo"), "within ;\npackage Dest\nend Dest;\n");
    let moves = 0;
    await page.routeWebSocket(/.*/, (ws) => {
      const server = ws.connectToServer();
      server.onMessage((m) => ws.send(m));
      ws.onMessage((m) => {
        server.send(m);
        // another window makes a file just then: this one looks at its own file, too, which is on its way to Dest
        if (JSON.parse(String(m)).op === "move_class" && !moves++)
          ws.send(JSON.stringify({ op: "files", by: "", gone: [] }));
      });
    });
    await page.reload();
    const shows = (name: string, k: number) =>
      until(`${name} with k=${k}`, async () => {
        const tab = await page.locator('.editor-tabs [aria-selected="true"]').allInnerTexts();
        const gain = await node(page, "d").allTextContents();
        return tab.join().split("\n").at(-1) === name && gain.join().includes(`k=${k}`);
      });
    const press = async (key: string) => {
      await page.waitForTimeout(700); // the canvas settles into one step
      await page.locator(".canvas").focus(); // else it is the undo of Files
      await page.keyboard.press(`ControlOrMeta+${key}`);
    };
    await node(page, "d").click({ timeout: 120_000 });
    await page.getByRole("dialog", { name: "d parameters" }).getByLabel("d.k", { exact: true }).fill("5");
    await page.keyboard.press("Enter");
    await page.keyboard.press("Escape");
    await shows("Rig", 5);
    await press("z");
    await shows("Rig", 3);

    const row = (name: string) => page.locator(`.file-row[data-path$="/work/${name}"]`);
    await row("Rig.mo").dragTo(row("Dest"));
    await shows("Dest.Rig", 3);
    const moved = page.locator(".toast", { hasText: "Done: move of Rig" });
    await moved.getByRole("button", { name: "Undo" }).click();
    await page.locator(".toast", { hasText: "Undone: move of Rig" }).waitFor();
    await shows("Rig", 3);
    assert.equal(await banner.count(), 0);
    await press("Shift+z");
    await shows("Rig", 5);
  } finally {
    await close();
  }
});
