import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { shot, skipServer, startApp, tempDir } from "./browser.ts";
import { openNotch } from "./notch-open.ts";

const skip = skipServer("text-errors.test.ts", { omc: true });

const at = (x: number, y = 0) =>
  `annotation(Placement(transformation(origin = {${x}, ${y}}, extent = {{-10, -10}, {10, 10}})))`;
const TANK = `model Tank "A tank filled at a constant rate"
  parameter Real A = 2 "Area";
  Modelica.Blocks.Sources.Constant q(k = 1) ${at(-40)};
  Real h(start = 0, fixed = true) "Level";
equation
  der(h) = q.y / A;
end Tank;
`;

test("the Text view marks a parse error where it is and in Messages; the diagram keeps the last model that parsed (gap 09)", {
  skip,
  timeout: 600_000,
}, async () => {
  const tmp = tempDir("articula-text-");
  const work = path.join(tmp, "work");
  fs.mkdirSync(work);
  fs.writeFileSync(path.join(work, "Tank.mo"), TANK);
  const { page, port, close } = await startApp(path.join(work, "Tank.mo"), tmp, { go: false });
  try {
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await page.goto(`http://127.0.0.1:${port}/`);
    const q = page.locator('.react-flow__node[data-id="q"]');
    await q.waitFor({ timeout: 180_000 });

    // line 6 loses its ;
    await page.getByRole("radio", { name: "Text" }).click();
    const editor = page.getByRole("textbox", { name: "Modelica source editor" });
    await editor.waitFor();
    await editor.click();
    await page.keyboard.press("ControlOrMeta+Home");
    for (let i = 0; i < 5; i++) await page.keyboard.press("ArrowDown");
    await page.keyboard.press("End");
    await page.keyboard.press("Backspace");
    // marked on a pause, before any Save: a dot in the gutter and the line underlined
    await page.locator(".cm-lint-marker-error").waitFor({ timeout: 30_000 });
    assert.ok(await page.locator(".cm-lintRange-error").count());
    // Simulate waits for a text that parses, and the run key says why
    await page.waitForFunction(
      () => document.querySelector(".notch-peek")?.textContent === "text doesn't parse",
      null,
      { timeout: 30_000 },
    );
    await page.keyboard.press("ControlOrMeta+.");
    const sim = page.locator(".notch-full").getByRole("button", { name: "Simulate", exact: true });
    assert.equal(await sim.isDisabled(), true);
    assert.match((await sim.getAttribute("title"))!, /The text doesn't parse: Simulate waits for it/);
    // and so does the open row, in the short words where the long ones have no room
    assert.equal(await page.locator(".notch-full .run-waits").innerText(), "text doesn't parse");
    await page.keyboard.press("ControlOrMeta+.");
    await editor.click();
    await shot(page, "text-error");

    // Save: the error in Messages, its source the line; the diagram keeps the model that parsed
    await page.keyboard.press("ControlOrMeta+s");
    await page.locator(".code-error").waitFor({ timeout: 30_000 });
    // the file has this text: typing on isn't a change of somebody else's
    for (const key of ["Space", "Space", "Backspace", "Backspace", "Space", "Backspace"]) {
      await page.keyboard.press(key);
      await page.waitForTimeout(500);
    }
    assert.equal(await page.getByRole("dialog", { name: /changed on disk/ }).count(), 0);
    await page.keyboard.press("ControlOrMeta+Backquote");
    const win = page.getByRole("dialog", { name: "Console" });
    await win.waitFor();
    await win.getByRole("tab", { name: /Messages/ }).click();
    await win
      .getByText(/SEMICOLON/)
      .first()
      .waitFor({ timeout: 30_000 });
    assert.match(await win.innerText(), /Tank\.mo:7/);
    await shot(page, "text-error-messages");
    await page.keyboard.press("Escape");
    assert.match(
      await page.locator(".code-error").innerText(),
      /^Saved, but omc can't read it \(.*SEMICOLON.*\): see the mark in the text\. The diagram keeps the last version that parsed\.$/,
    );
    await page.getByRole("radio", { name: "Diagram" }).click();
    await q.waitFor({ timeout: 30_000 });

    // the tip's quick fix: Add ; and the marks go, from the text and from Messages
    await page.getByRole("radio", { name: "Text" }).click();
    await page.locator(".cm-lintRange-error").hover();
    await page.getByRole("button", { name: "Add ;" }).click();
    await page.locator(".cm-lint-marker-error").waitFor({ state: "detached", timeout: 30_000 });
    await page.waitForFunction(
      () => document.querySelector(".notch-peek")?.textContent !== "text doesn't parse",
      null,
      { timeout: 30_000 },
    );
    await page.keyboard.press("ControlOrMeta+Backquote");
    await win.getByRole("tab", { name: /Messages/ }).click();
    await page.waitForFunction(
      () => !/SEMICOLON/.test(document.querySelector('[role="dialog"][aria-label="Console"]')?.textContent ?? ""),
      null,
      { timeout: 30_000 },
    );
    await page.keyboard.press("Escape");
    assert.deepEqual(errors, []);
  } finally {
    await close();
  }
});

const LOOSE = `model Loose "A resistor with nothing wired to it, and an unknown that nothing sets"
  Modelica.Electrical.Analog.Basic.Resistor R1(R = 1) ${at(-40)};
  Real x;
end Loose;
`;

test("while the text doesn't parse, the notch shows no errors of the last check", {
  skip,
  timeout: 600_000,
}, async () => {
  const tmp = tempDir("articula-stale-errors-");
  const work = path.join(tmp, "work");
  fs.mkdirSync(work);
  fs.writeFileSync(path.join(work, "Loose.mo"), LOOSE);
  // wide: the open notch has room for the reason
  const wide = { viewport: { width: 1920, height: 900 } };
  const { page, close } = await startApp(path.join(work, "Loose.mo"), tmp, { context: wide });
  try {
    const unconnected = page.getByRole("button", { name: /unconnected: Fix them/ });
    const balance = page.getByRole("status", { name: "Equation and unknown balance" });
    await page.locator('.react-flow__node[data-id="R1"]').waitFor({ timeout: 180_000 }); // the notch is there with it
    await openNotch(page);
    await unconnected.waitFor({ timeout: 180_000 });
    await balance.waitFor();

    await page.getByRole("radio", { name: "Text" }).click();
    const editor = page.getByRole("textbox", { name: "Modelica source editor" });
    await editor.waitFor();
    await editor.click();
    await page.keyboard.press("ControlOrMeta+Home");
    await page.keyboard.press("ArrowDown");
    await page.keyboard.press("End");
    await page.keyboard.press("Backspace");
    await page.waitForFunction(
      () => document.querySelector(".notch-peek")?.textContent === "text doesn't parse",
      null,
      { timeout: 30_000 },
    );
    await openNotch(page);
    await page.locator(".notch-full .run-waits").waitFor();
    assert.equal(await unconnected.count(), 0);
    assert.equal(await balance.count(), 0);
    assert.equal((await page.locator(".notch-full .run-err").allInnerTexts()).length, 1, "only the reason");
    await shot(page, "text-error-notch");

    // it parses again: what the check found is back
    await editor.click();
    await page.keyboard.press("ControlOrMeta+z");
    await openNotch(page);
    await unconnected.waitFor({ timeout: 30_000 });
    await balance.waitFor();
  } finally {
    await close();
  }
});
