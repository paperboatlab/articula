// End to end in a browser: a class of one's own that is changed and saved looks as it is now where it is a part. Needs
// the built page (npm run build), the built server (npm run build:server), omc (paperboat's omc runtime) and a Chrome
// or Chromium; skipped without.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { shot, skipServer, startApp, tempDir } from "./browser.ts";

const skip = skipServer("looksSaved.test.ts", { omc: true });

const at = (x: number, y = 0) =>
  `annotation(Placement(transformation(origin = {${x}, ${y}}, extent = {{-10, -10}, {10, 10}})))`;
const output = (name: string, y: number) => `  Modelica.Blocks.Interfaces.RealOutput ${name} ${at(100, y)};\n`;
const tank = (ports: string[]) =>
  `within Lab;\nmodel Tank\n${ports.map((p, i) => output(p, 40 * i)).join("")}equation\n${ports.map((p) => `  ${p} = 1;\n`).join("")}end Tank;\n`;
const PLANT = `within Lab;\nmodel Plant\n  Lab.Tank a ${at(-40)};\n  Lab.Tank b ${at(40)};\nend Plant;\n`;

test("a tank that gets an output and is saved has it where it is a part (#688)", {
  skip,
  timeout: 600_000,
}, async () => {
  const tmp = tempDir("articula-looks-");
  const lab = path.join(tmp, "work", "Lab");
  fs.mkdirSync(lab, { recursive: true });
  fs.writeFileSync(path.join(lab, "package.mo"), "package Lab\nend Lab;\n");
  fs.writeFileSync(path.join(lab, "Tank.mo"), tank(["y"]));
  fs.writeFileSync(path.join(lab, "Plant.mo"), PLANT);
  const { page, close } = await startApp(path.join(lab, "Plant.mo"), tmp);
  const port = (part: string, id: string) =>
    page.locator(`.react-flow__node[data-id="${part}"] .react-flow__handle[data-handleid="${id}"]`);
  const tab = (name: RegExp) => page.getByRole("tablist", { name: "Open models" }).getByRole("tab", { name });
  try {
    await port("a", "y").waitFor({ timeout: 180_000 });
    await page.getByRole("tab", { name: "Files" }).click();
    await page.locator(".side-files").getByText("Tank", { exact: true }).click();
    await tab(/Tank/).waitFor({ timeout: 60_000 });
    await page.getByRole("radio", { name: "Text" }).click();
    const editor = page.locator(".stage-text .cm-content");
    await editor.getByText("model Tank").waitFor({ timeout: 60_000 });
    await editor.click();
    await page.keyboard.press("ControlOrMeta+a");
    await page.keyboard.insertText(tank(["y", "z"]));
    await page.keyboard.press("ControlOrMeta+s");
    const deadline = Date.now() + 60_000;
    while (fs.readFileSync(path.join(lab, "Tank.mo"), "utf8") !== tank(["y", "z"])) {
      assert.ok(Date.now() < deadline, "Tank.mo isn't saved");
      await page.waitForTimeout(200);
    }
    await page.getByRole("radio", { name: "Diagram" }).click();
    await tab(/Plant/).click();
    await port("a", "y").waitFor({ timeout: 60_000 });
    await page.waitForTimeout(1500); // the layout settles
    await shot(page, "looks-saved");
    await port("a", "z").waitFor({ timeout: 30_000 });
    await port("b", "z").waitFor();
  } finally {
    await close();
  }
});
