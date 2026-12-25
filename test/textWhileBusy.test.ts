// In a browser: the Text view takes typing as soon as the file is read, also while OpenModelica still works on the
// model (a big one takes it seconds), and never with the text from before an edit in the Diagram, whose save comes
// first (#418). Needs the built page (npm run build), the built server (npm run build:server), omc (paperboat's omc
// runtime) and a Chrome or Chromium; skipped without.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { CTRL, skipServer, startApp, tempDir } from "./browser.ts";

const skip = skipServer("textWhileBusy.test.ts", { omc: true });
const KEY = CTRL === "Ctrl" ? "Control" : "Meta";

const TANK = `model Tank
  Pipe p(q = 1) annotation(Placement(transformation(extent = {{-10, -10}, {10, 10}})));
end Tank;

model Pipe
  parameter Real q = 2;
end Pipe;
`;

test("Text takes typing while OpenModelica works, and after an edit only with the edit in it", {
  skip,
  timeout: 120_000,
}, async () => {
  const tmp = tempDir("articula-text-busy-");
  const file = path.join(tmp, "work", "Tank.mo");
  fs.mkdirSync(path.dirname(file));
  fs.writeFileSync(file, TANK);
  const { page, url, close } = await startApp(file, tmp, { go: false });
  try {
    // omc works on the flat model until the test lets it end: that connection answers nothing else before
    let release = () => {};
    const released = new Promise<void>((done) => (release = done));
    let ask = () => {};
    const asked = new Promise<void>((done) => (ask = done));
    await page.routeWebSocket(url.replace("http:", "ws:"), (socket) => {
      const server = socket.connectToServer();
      const held = new Set<unknown>();
      socket.onMessage((raw) => {
        const request = JSON.parse(String(raw));
        // the first run's offer of the standard library: none here
        if (request.op === "packages" && request.action === "msl-offer")
          return socket.send(JSON.stringify({ id: request.id, ok: true, result: { offer: "" } }));
        if (request.op === "instantiate_model") {
          held.add(request.id);
          ask();
        }
        server.send(raw);
      });
      let turn: Promise<unknown> = Promise.resolve();
      server.onMessage((raw) => {
        if (held.has(JSON.parse(String(raw)).id)) turn = turn.then(() => released);
        turn = turn.then(() => socket.send(raw));
      });
    });
    await page.goto(url);
    await page.getByRole("radio", { name: "Diagram" }).click({ timeout: 60_000 });
    await page.locator('[data-menu="model"]').click();
    await page.locator(".menu-item", { hasText: "Show the flat model" }).click(); // the Text view opens on it
    await asked;

    const editor = page.locator(".stage-text .code-editor .cm-content");
    await page.getByRole("radio", { name: "Model", exact: true }).click();
    await editor.click({ timeout: 5_000 }); // refused while the text takes no typing
    await page.keyboard.press(`${KEY}+End`);
    await page.keyboard.type("// typed");
    assert.match(await editor.innerText(), /\/\/ typed/);
    release();
    await page.keyboard.press(`${KEY}+s`);
    await page.waitForFunction(() => !document.title.startsWith("● "));
    assert.match(fs.readFileSync(file, "utf8"), /\/\/ typed/);

    // an edit in the Diagram and Text at once, before omc has answered the edit
    await page.getByRole("radio", { name: "Diagram" }).click();
    await page.locator('.react-flow__node[data-id="p"]').click();
    const q = page.getByRole("dialog", { name: "p parameters" }).getByLabel("p.q", { exact: true });
    await q.fill("3");
    const open = await page.evaluate(async () => {
      const text = [...document.querySelectorAll<HTMLElement>("[role=radio]")].find((r) => r.textContent === "Text")!;
      const enter = { key: "Enter", code: "Enter", keyCode: 13, bubbles: true, cancelable: true };
      document.activeElement!.dispatchEvent(new KeyboardEvent("keydown", enter));
      (document.activeElement as HTMLElement).blur();
      text.click();
      // each text that takes typing from here on, until the edit is in it
      const seen: string[] = [];
      for (let i = 0; i < 1200 && !/q = 3/.test(seen.at(-1) ?? ""); i++) {
        await new Promise(requestAnimationFrame);
        const content = document.querySelector(".stage-text .code-editor:not([inert]) .cm-content");
        const p = /q = \d/.exec(content?.textContent ?? "")?.[0];
        if (p && p !== seen.at(-1)) seen.push(p);
      }
      return seen;
    });
    assert.deepEqual(open, ["q = 3"]);
    assert.match(fs.readFileSync(file, "utf8"), /q = 3[\s\S]*\/\/ typed/);
  } finally {
    await close();
  }
});

test("on the way to a model opened before, the text takes no letters that would be lost", {
  skip,
  timeout: 120_000,
}, async () => {
  const tmp = tempDir("articula-text-leaving-");
  const work = path.join(tmp, "work");
  fs.mkdirSync(work);
  fs.writeFileSync(path.join(work, "Tank.mo"), "model Tank\nend Tank;\n");
  const pipe = path.join(work, "Pipe.mo");
  fs.writeFileSync(pipe, "model Pipe\n  Real x;\nend Pipe;\n");
  const { page, url, close } = await startApp(path.join(work, "Tank.mo"), tmp, { go: false });
  try {
    // the save that leaving waits for is answered when the test says
    let hold = false;
    let answered = (_: () => void) => {};
    const saving = new Promise<() => void>((done) => (answered = done));
    await page.routeWebSocket(url.replace("http:", "ws:"), (socket) => {
      const server = socket.connectToServer();
      const held = new Set<unknown>();
      socket.onMessage((raw) => {
        const request = JSON.parse(String(raw));
        if (request.op === "packages" && request.action === "msl-offer")
          return socket.send(JSON.stringify({ id: request.id, ok: true, result: { offer: "" } }));
        if (hold && request.op === "save") held.add(request.id);
        server.send(raw);
      });
      server.onMessage((raw) => {
        if (held.has(JSON.parse(String(raw)).id)) answered(() => socket.send(raw));
        else socket.send(raw);
      });
    });
    await page.goto(url);
    const tab = (name: string) => page.getByRole("tablist", { name: "Open models" }).getByRole("tab", { name });
    await page.getByRole("radio", { name: "Icon" }).waitFor({ timeout: 60_000 });
    await page.getByRole("tab", { name: "Files" }).click();
    await page.locator(".side-files").getByText("Pipe", { exact: true }).click();
    await page.getByRole("main", { name: "Pipe" }).waitFor({ timeout: 60_000 });
    await page.getByRole("radio", { name: "Text" }).click();
    const editor = page.locator(".stage-text .cm-content");
    await editor.locator(".cm-line", { hasText: "Real x;" }).click();
    await page.keyboard.press("End");
    await page.keyboard.type(" // one");

    const line = (await editor.locator(".cm-line", { hasText: "Real x;" }).boundingBox())!;
    hold = true;
    await tab("Tank").click();
    const release = await saving;
    // back into the line that was typed in, as before the tab was asked for
    await page.mouse.click(line.x + line.width - 2, line.y + line.height / 2);
    await page.keyboard.press("End");
    await page.keyboard.type(" two");
    assert.doesNotMatch(await editor.innerText(), /two/, "no letters are taken into the text that is leaving");
    release();
    await page.getByRole("main", { name: "Tank" }).waitFor({ timeout: 60_000 });
    await tab("Pipe").click();
    await editor.locator(".cm-line", { hasText: "Real x; // one" }).waitFor();
  } finally {
    await close();
  }
});
