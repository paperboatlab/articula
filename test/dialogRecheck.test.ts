// End to end in a browser: a part's dialog writes no `each` before an array, and after a redeclare in it the notch
// says the new balance with no Check asked for. Needs the built page (npm run build), the built server (npm run
// build:server), omc (paperboat's omc runtime) and a Chrome or Chromium; skipped without.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { skipServer, startApp, tempDir } from "./browser.ts";

const skip = skipServer("dialogRecheck.test.ts", { omc: true });

const at = (x: number) => `annotation(Placement(transformation(origin = {${x}, 0}, extent = {{-10, -10}, {10, 10}})))`;
const CLASSES = {
  "package.mo": "package Lab\nend Lab;\n",
  "Plant.mo": `within Lab;
model Plant
  parameter Real gains[3] = {1, 2, 3};
  Modelica.Blocks.Sources.Constant g[3](each k = 1) ${at(-40)};
  Lab.Holder h ${at(40)};
end Plant;
`,
  "Holder.mo": `within Lab;
model Holder
  replaceable model Core = Lab.Open constrainedby Lab.Open;
  Core core;
end Holder;
`,
  "Open.mo": "within Lab;\nmodel Open\n  Real x;\nend Open;\n",
  "Done.mo": "within Lab;\nmodel Done\n  extends Lab.Open;\nequation\n  x = 1;\nend Done;\n",
};

test("a part's dialog: an array's name is written without each, and a redeclare is checked at once", {
  skip,
  timeout: 600_000,
}, async () => {
  const tmp = tempDir("articula-recheck-");
  const lab = path.join(tmp, "work", "Lab");
  fs.mkdirSync(lab, { recursive: true });
  for (const [name, text] of Object.entries(CLASSES)) fs.writeFileSync(path.join(lab, name), text);
  const { page, close } = await startApp(path.join(lab, "Plant.mo"), tmp);
  const node = (part: string) => page.locator(`.react-flow__node[data-id="${part}"]`);
  const dialog = page.getByRole("dialog");
  const open = async (part: string) => {
    await node(part).dblclick({ position: { x: 5, y: 5 } });
    await dialog.getByRole("button", { name: "OK" }).waitFor({ timeout: 60_000 });
  };
  const ok = async () => {
    await dialog.getByRole("button", { name: "OK" }).click();
    await dialog.waitFor({ state: "hidden", timeout: 60_000 });
  };
  try {
    await node("h").waitFor({ timeout: 180_000 });
    await page.locator(".notch-peek").getByText("1 error").waitFor({ timeout: 120_000 }); // h.core.x has no equation

    await open("g");
    await dialog
      .locator(".set-row")
      .filter({ has: page.locator('b:text-is("k")') })
      .locator("input")
      .first()
      .fill("gains");
    assert.match(await dialog.getByLabel("The declaration after OK").innerText(), /\(k = gains\)/);
    await ok();
    await page.keyboard.press("ControlOrMeta+s");
    const file = path.join(lab, "Plant.mo");
    const deadline = Date.now() + 30_000;
    while (!fs.readFileSync(file, "utf8").includes("gains)") && Date.now() < deadline) await page.waitForTimeout(200);
    assert.match(fs.readFileSync(file, "utf8"), /g\[3\]\(k = gains\)/);

    await open("h");
    await dialog.getByLabel("Modifiers", { exact: true }).fill("redeclare model Core = Lab.Done");
    await ok();
    await page.locator(".notch-peek").getByText("balanced").waitFor({ timeout: 60_000 });
  } finally {
    await close();
  }
});
