// End to end in a browser: the popover of a part says the units its class declares, as the dialog does (#677). Needs
// the built page (npm run build), the built server (npm run build:server), omc (paperboat's omc runtime) and a Chrome or
// Chromium; skipped without.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { skipServer, startApp, tempDir } from "./browser.ts";

const skip = skipServer("popoverUnits.test.ts", { omc: true });

const at = (x: number, y = 0) =>
  `annotation(Placement(transformation(origin = {${x}, ${y}}, extent = {{-10, -10}, {10, 10}})))`;
const PLANT = `within Lab;
model Plant
  Modelica.Blocks.Continuous.FirstOrder f(T = 1) ${at(-80, 40)};
  Modelica.Blocks.Continuous.PI p ${at(-30, 40)};
  Modelica.Mechanics.Rotational.Components.Spring s(c = 1) ${at(20, 40)};
  Modelica.Mechanics.Rotational.Components.Damper d(d = 1) ${at(70, 40)};
  Modelica.Thermal.HeatTransfer.Components.HeatCapacitor h(C = 1) ${at(-80, -40)};
  Modelica.Thermal.HeatTransfer.Components.ThermalConductor g(G = 1) ${at(-30, -40)};
  Lab.Tank t ${at(20, -40)};
end Plant;
`;
const TANK = `within Lab;
model Tank "Of one's own"
  parameter Modelica.Units.SI.Volume V = 1;
  parameter Real area(unit = "m2") = 2;
  parameter Real count = 3;
end Tank;
`;
/** What each part's popover says beside these; "" for none. */
const UNITS: Record<string, Record<string, string>> = {
  f: { T: "s", k: "" },
  p: { T: "s", k: "" },
  s: { c: "N.m/rad" },
  d: { d: "N.m.s/rad" },
  h: { C: "J/K" },
  g: { G: "W/K" },
  t: { V: "m3", area: "m2", count: "" },
};

test("the popover and the dialog of a part say the same units (#677)", { skip, timeout: 600_000 }, async () => {
  const tmp = tempDir("articula-units-");
  const lab = path.join(tmp, "work", "Lab");
  fs.mkdirSync(lab, { recursive: true });
  fs.writeFileSync(path.join(lab, "package.mo"), "package Lab\nend Lab;\n");
  fs.writeFileSync(path.join(lab, "Tank.mo"), TANK);
  fs.writeFileSync(path.join(lab, "Plant.mo"), PLANT);
  const { page, close } = await startApp(path.join(lab, "Plant.mo"), tmp);
  const node = (part: string) => page.locator(`.react-flow__node[data-id="${part}"]`);
  /** The unit beside each name of the rows `rows`, each with its name in `name`. */
  const said = (rows: string, name: string, unit: string) =>
    page
      .locator(rows)
      .evaluateAll(
        (els, [name, unit]) =>
          Object.fromEntries(
            els.map((e) => [e.querySelector(name)!.textContent!, e.querySelector(unit)?.textContent ?? ""]),
          ),
        [name, unit] as const,
      );
  const shots = async (of: string) => {
    if (!process.env.PB_SHOTS) return;
    const theme = (name: string) =>
      page.evaluate((name) => {
        document.documentElement.dataset.theme = name;
      }, name);
    for (const name of ["light", "dark"]) {
      await theme(name);
      await page.waitForTimeout(500);
      await page.screenshot({ path: path.join(process.env.PB_SHOTS, `articula-units-${of}-${name}.png`) });
    }
    await theme("light");
  };
  try {
    await node("t").waitFor({ timeout: 180_000 });
    await page.waitForTimeout(1500); // the first layout settles
    const wrong: unknown[] = [];
    for (const [part, expected] of Object.entries(UNITS)) {
      await node(part).click({ position: { x: 5, y: 5 } });
      const popover = page.getByRole("dialog", { name: `${part} parameters` });
      await popover.waitFor();
      const rows = () => said(".studio-popover .studio-param-row", ".studio-param-id", ".studio-unit");
      const these = async () => {
        const all = await rows();
        return Object.fromEntries(Object.keys(expected).map((n) => [n, all[n]]));
      };
      // the units come once the class is read
      const deadline = Date.now() + 30_000;
      const want = JSON.stringify(expected);
      while (JSON.stringify(await these()) !== want && Date.now() < deadline) await page.waitForTimeout(200);
      await shots(part);
      if (JSON.stringify(await these()) !== want) wrong.push([part, await these(), expected]);
      const inPopover = await rows();
      await page.keyboard.press("Escape");
      await popover.waitFor({ state: "hidden" });

      await node(part).dblclick({ position: { x: 5, y: 5 } });
      await page.locator(".set-row").first().waitFor({ timeout: 60_000 });
      const inDialog = await said(".set-row", ".sl b", ".cd-unit");
      for (const [n, u] of Object.entries(inPopover))
        if (n in inDialog) assert.equal(u, inDialog[n], `${part}.${n}: popover and dialog`);
      assert.ok(
        Object.keys(expected).every((n) => n in inDialog),
        `${part}: ${Object.keys(inDialog)}`,
      );
      await page.keyboard.press("Escape");
      await page.locator(".set-row").first().waitFor({ state: "hidden" });
    }
    assert.deepEqual(wrong, []);
  } finally {
    await close();
  }
});
