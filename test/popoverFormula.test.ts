// End to end in a browser: the popover of a part shows what a formula comes to where OpenModelica can say it, and × puts
// that in its place; where nobody knows it there is no number and no ×. Needs the built page (npm run build), the built
// server (npm run build:server), omc (paperboat's omc runtime) and a Chrome or Chromium; skipped without.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { shot, skipServer, startApp, tempDir } from "./browser.ts";

const skip = skipServer("popoverFormula.test.ts", { omc: true });

const at = (x: number, y: number) =>
  `annotation(Placement(transformation(origin = {${x}, ${y}}, extent = {{-10, -10}, {10, 10}})))`;
const LADDER = `model Ladder
  parameter Real R0 = 10;
  parameter Real twice = 2*R0;
  Modelica.Electrical.Analog.Basic.Resistor R1(R = 100*sqrt(2)) ${at(-80, 40)};
  Modelica.Electrical.Analog.Basic.Resistor R2(R = R0) ${at(20, 40)};
  Modelica.Electrical.Analog.Basic.Resistor R3(R = twice) ${at(-80, -10)};
  Modelica.Electrical.Analog.Basic.Resistor R4[2](R = fill(R0, 2)) ${at(20, -10)};
  Modelica.Electrical.Analog.Basic.Resistor R5[2](R = {R0*i for i in 1:2}) ${at(-80, -60)};
  Modelica.Mechanics.Rotational.Components.Inertia J(J = 1, phi(fixed = true)) ${at(20, -60)};
end Ladder;
`;
/** What each part's popover says for a value that is no number: the formula, what it comes to, and what × keeps. */
const SAYS: Record<string, [name: string, formula: string, is: string, keep: string][]> = {
  R1: [["R", "100*sqrt(2)", "141.421", "Unbind R (keep 141.421)"]],
  R2: [["R", "R0", "10", "Unbind R (keep 10)"]],
  R3: [["R", "twice", "20", "Unbind R (keep 20)"]],
  R4: [["R", "fill(R0, 2)", "", ""]],
  R5: [
    ["R5[1].R", "{R0*i for i in 1:2}", "", ""],
    ["R5[2].R", "{R0*i for i in 1:2}", "", ""],
  ],
  J: [["phi.fixed", "true", "", ""]],
};

test("the popover of a part shows what a formula comes to, and no number where nobody knows it", {
  skip,
  timeout: 600_000,
}, async () => {
  const tmp = tempDir("articula-formula-");
  const file = path.join(tmp, "work", "Ladder.mo");
  fs.mkdirSync(path.dirname(file));
  fs.writeFileSync(file, LADDER);
  const { page, close } = await startApp(file, tmp);
  const node = (part: string) => page.locator(`.react-flow__node[data-id="${part}"]`);
  const popover = (part: string) => page.getByRole("dialog", { name: `${part} parameters` });
  const formulas = (part: string) =>
    popover(part)
      .locator(".studio-param-row:has(.studio-bound-chip)")
      .evaluateAll((rows) =>
        rows.map((row) => [
          row.querySelector(".studio-param-id")!.textContent!,
          row.querySelector(".studio-bound-ref")!.textContent!.replace(/, */g, ", "),
          row.querySelector(".studio-bound-val")?.textContent ?? "",
          row.querySelector("button")?.title ?? "",
        ]),
      );
  try {
    await node("J").waitFor({ timeout: 180_000 });
    await page.waitForTimeout(1500); // the first layout settles
    const said: Record<string, string[][]> = {};
    for (const part of Object.keys(SAYS)) {
      await node(part).click({ position: { x: 5, y: 5 } });
      await popover(part).waitFor();
      said[part] = await formulas(part);
      await shot(page, `formula-${part}`);
      await page.keyboard.press("Escape");
      await popover(part).waitFor({ state: "hidden" });
    }
    assert.deepEqual(said, SAYS);

    // × writes what it said, and nothing else of the file
    await node("R1").click({ position: { x: 5, y: 5 } });
    await popover("R1").getByRole("button", { name: "×" }).click();
    await popover("R1").getByRole("textbox", { name: "R1.R" }).waitFor();
    await page.keyboard.press("Escape");
    await page.keyboard.press("ControlOrMeta+s");
    const kept = LADDER.replace("100*sqrt(2)", "141.421");
    for (const until = Date.now() + 30_000; fs.readFileSync(file, "utf8") !== kept; await page.waitForTimeout(100))
      assert.ok(Date.now() < until, fs.readFileSync(file, "utf8"));
  } finally {
    await close();
  }
});
