// End to end in a browser (articula#601): after Undo and Redo of a move and of a rename in Files the window shows the
// class under its name now, and an edit of the diagram is made and saved there. Needs the built page (npm run build), the
// built server (npm run build:server), omc (paperboat's omc runtime) and a Chrome or Chromium; skipped without.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { skipServer, startApp, tempDir } from "./browser.ts";

const skip = skipServer("filesUndone.test.ts", { omc: true });

test("after Undo and Redo of a move and a rename, the window has the class under its name now (#601)", {
  skip,
  timeout: 240_000,
}, async () => {
  const tmp = tempDir("articula-undone-");
  const work = path.join(tmp, "work");
  fs.mkdirSync(path.join(work, "Dest"), { recursive: true });
  fs.writeFileSync(path.join(work, "Dest/package.mo"), "within ;\npackage Dest\nend Dest;\n");
  const at = "annotation(Placement(transformation(extent = {{-10, -10}, {10, 10}})))";
  for (const name of ["Pump", "Tank"])
    fs.writeFileSync(
      path.join(work, `${name}.mo`),
      `model ${name}\n  Modelica.Blocks.Math.Gain g(k = 1) ${at};\nend ${name};\n`,
    );
  const { page, close } = await startApp(path.join(work, "Tank.mo"), tmp);
  try {
    const row = (name: string) => page.locator(`.file-row[data-path$="/work/${name}"]`);
    const toast = async (words: string, key: string) =>
      page.locator(".toast", { hasText: words }).getByRole("button", { name: key }).click({ timeout: 60_000 });
    /** The window is on `file`, and a value set on its diagram gets into that file, the only one of its name. */
    const edits = async (file: string, k: string) => {
      const name = path.basename(file);
      await page.waitForFunction((t) => document.title === t, `${name} · Articula`, { timeout: 60_000 });
      await page.locator('.react-flow__node[data-id="g"]').click();
      await page.getByRole("dialog", { name: "g parameters" }).getByLabel("g.k", { exact: true }).fill(k);
      await page.keyboard.press("Enter");
      await page.waitForFunction((t) => document.title === t, `● ${name} · Articula`, { timeout: 20_000 });
      await page.keyboard.press("Escape");
      await page.keyboard.press("ControlOrMeta+s");
      await page.waitForFunction((t) => document.title === t, `${name} · Articula`, { timeout: 20_000 });
      assert.match(fs.readFileSync(path.join(work, file), "utf8"), new RegExp(`g\\(k ?= ?${k}\\)`));
      const others = ["Pump.mo", "Pomp.mo", "Dest/Pump.mo"].filter((one) => one !== file);
      assert.deepEqual(
        others.filter((one) => fs.existsSync(path.join(work, one))),
        [],
      );
    };

    await row("Pump.mo").click({ timeout: 120_000 });
    await edits("Pump.mo", "2");
    await row("Pump.mo").dragTo(row("Dest"));
    await toast("Done: move of Pump", "Undo");
    await page.locator(".toast", { hasText: "Undone: move of Pump" }).waitFor({ timeout: 60_000 });
    await edits("Pump.mo", "3");
    await toast("Undone: move of Pump", "Redo");
    await row("Dest/Pump.mo").waitFor({ timeout: 60_000 });
    await edits("Dest/Pump.mo", "4");
    await toast("Done: move of Pump", "Undo");
    await row("Pump.mo").waitFor({ timeout: 60_000 });
    await edits("Pump.mo", "5");

    await row("Pump.mo").click({ button: "right" });
    await page.getByRole("menuitem", { name: /Rename/ }).click();
    await page.getByLabel("New class name").fill("Pomp");
    await page.getByRole("button", { name: "Rename", exact: true }).click(); // once it knows what uses the class
    await toast("Renamed Pump to Pomp", "Undo");
    await row("Pump.mo").waitFor({ timeout: 60_000 });
    await edits("Pump.mo", "6");
    await toast("Undone: rename of Pump", "Redo");
    await row("Pomp.mo").waitFor({ timeout: 60_000 });
    await edits("Pomp.mo", "7");
  } finally {
    await close();
  }
});

test("what is typed while the window follows a moved file or a renamed class goes along into it", {
  skip,
  timeout: 240_000,
}, async () => {
  const tmp = tempDir("articula-typed-");
  const work = path.join(tmp, "work");
  fs.mkdirSync(path.join(work, "Dest"), { recursive: true });
  fs.writeFileSync(path.join(work, "Dest/package.mo"), "within ;\npackage Dest\nend Dest;\n");
  const at = "annotation(Placement(transformation(extent = {{-10, -10}, {10, 10}})))";
  for (const name of ["Pump", "Tank"])
    fs.writeFileSync(
      path.join(work, `${name}.mo`),
      `model ${name}\n  Modelica.Blocks.Math.Gain g(k = 1) ${at};\nend ${name};\n`,
    );
  const { page, close } = await startApp(path.join(work, "Tank.mo"), tmp);
  try {
    // the answer to the next `op` waits until it is let go: `come` once the server has made it
    let next = "";
    let come = () => {};
    let gone: Promise<void> = Promise.resolve();
    let letGo = () => {};
    const hold = (op: string) => {
      next = op;
      gone = new Promise((done) => (letGo = done));
      return new Promise<void>((done) => (come = done));
    };
    await page.routeWebSocket(/.*/, (ws) => {
      const server = ws.connectToServer();
      const held = new Set<number>();
      ws.onMessage((m) => {
        const { op, id } = JSON.parse(String(m));
        if (op === next) {
          next = "";
          held.add(id);
        }
        server.send(m);
      });
      server.onMessage((m) => {
        const { id, ok } = JSON.parse(String(m));
        if (ok === undefined || !held.delete(id)) return ws.send(m);
        come();
        void gone.then(() => ws.send(m));
      });
    });
    await page.reload();
    const row = (name: string) => page.locator(`.file-row[data-path$="/work/${name}"]`);
    const titled = (test: string) =>
      page.waitForFunction((t) => new RegExp(t).test(document.title), test, { timeout: 60_000 });
    /** `k` typed on the diagram and saved while the answer to `op`, which `step` asks, is on its way: it is in `file`. */
    const typedMeanwhile = async (op: string, step: () => Promise<unknown>, k: string, file: string) => {
      const made = hold(op);
      await step();
      await made;
      await page.locator('.react-flow__node[data-id="g"]').click();
      await page.getByRole("dialog", { name: "g parameters" }).getByLabel("g.k", { exact: true }).fill(k);
      await page.keyboard.press("Enter");
      await page.keyboard.press("Escape");
      await page.keyboard.press("ControlOrMeta+s");
      await titled("^● "); // unsaved from the moment it is typed
      letGo();
      const is = () =>
        fs.existsSync(path.join(work, file)) &&
        new RegExp(`g\\(k ?= ?${k}\\)`).test(fs.readFileSync(path.join(work, file), "utf8"));
      for (const until = Date.now() + 30_000; !is() && Date.now() < until; ) await page.waitForTimeout(100);
      assert.ok(is(), `${file} has k = ${k}: ${await page.locator(".toast").allInnerTexts()}`);
      await titled("^[^●]");
    };

    await page.waitForFunction(() => document.title === "Tank.mo · Articula", null, { timeout: 120_000 });
    await row("Pump.mo").click();
    await titled("^Pump.mo ");
    await page.locator('.react-flow__node[data-id="g"]').waitFor();
    // moved, the server has not answered yet; then: read at its new place, not shown yet
    await typedMeanwhile("move_class", () => row("Pump.mo").dragTo(row("Dest")), "2", "Dest/Pump.mo");
    await typedMeanwhile(
      "open",
      () => page.locator(".toast", { hasText: "Done: move of Pump" }).getByRole("button", { name: "Undo" }).click(),
      "3",
      "Pump.mo",
    );
    assert.ok(!fs.existsSync(path.join(work, "Dest/Pump.mo")));
    await row("Pump.mo").click({ button: "right" });
    await page.getByRole("menuitem", { name: /Rename/ }).click();
    await page.getByLabel("New class name").fill("Pomp");
    await typedMeanwhile(
      "open",
      () => page.getByRole("button", { name: "Rename", exact: true }).click(),
      "4",
      "Pomp.mo",
    );
    assert.ok(!fs.existsSync(path.join(work, "Pump.mo")));
  } finally {
    await close();
  }
});

test("Ctrl Z after Delete brings back that file, also while the next model still opens", {
  skip,
  timeout: 240_000,
}, async () => {
  const tmp = tempDir("articula-delete-");
  const work = path.join(tmp, "work");
  fs.mkdirSync(work);
  for (const name of ["Pump", "Tank", "Valve"])
    fs.writeFileSync(path.join(work, `${name}.mo`), `model ${name}\n  Real x = 1;\nend ${name};\n`);
  const { page, close } = await startApp(path.join(work, "Tank.mo"), tmp);
  try {
    // the answer to an "open" waits until it is let go
    let hold = false;
    let letGo = () => {};
    const gone = new Promise<void>((done) => (letGo = done));
    await page.routeWebSocket(/.*/, (ws) => {
      const server = ws.connectToServer();
      const held = new Set<number>();
      ws.onMessage((m) => {
        const { op, id } = JSON.parse(String(m));
        if (hold && op === "open") held.add(id);
        server.send(m);
      });
      server.onMessage((m) => {
        if (held.has(JSON.parse(String(m)).id)) void gone.then(() => ws.send(m));
        else ws.send(m);
      });
    });
    await page.reload();
    const row = (name: string) => page.locator(`.file-row[data-path$="/work/${name}.mo"]`);
    const moved = (name: string) => page.locator(".toast", { hasText: `Moved ${name}.mo to the trash` });
    await page.waitForFunction(() => document.title === "Tank.mo · Articula", null, { timeout: 120_000 });
    await row("Valve").press("Delete");
    await moved("Valve").waitFor();
    // the only open model: another one is opened in its place
    hold = true;
    await row("Tank").press("Delete");
    await moved("Tank").waitFor();
    await row("Pump").press("ControlOrMeta+z");
    letGo();
    await page.locator(".toast", { hasText: "Restored Tank.mo" }).waitFor();
    await row("Tank").waitFor();
    assert.deepEqual(
      fs
        .readdirSync(work)
        .filter((f) => f.endsWith(".mo"))
        .sort(),
      ["Pump.mo", "Tank.mo"],
    );
  } finally {
    await close();
  }
});
