// End to end in a browser: the blocks Import makes (Data table, Linear model) have vector ports whose size their
// matrices give, `final`, so a wire to one picks an element that is there. Needs the built page (npm run build), the
// built server (npm run build:server), omc (paperboat's omc runtime) and a Chrome or Chromium; skipped without.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { omcFrom, shot, skipServer, startApp, tempDir } from "./browser.ts";

const skip = skipServer("wireImported.test.ts", { omc: true });

const at = (x: number, y = 0) =>
  `annotation(Placement(transformation(origin = {${x}, ${y}}, extent = {{-10, -10}, {10, 10}})))`;
// as the imports write them
const RIG = `model Rig "Imported blocks"
  Modelica.Blocks.Sources.CombiTimeTable table(tableOnFile = false, table = [0, 1, 2; 1, 3, 4], columns = {2, 3}) ${at(-60, 30)};
  Modelica.Blocks.Sources.Step step ${at(-60, -30)};
  Modelica.Blocks.Math.Gain g(k = 2) ${at(0, 60)};
  Modelica.Blocks.Continuous.StateSpace plant(A = [0, 1; -2, -3], B = [1, 0; 0, 1], C = [1, 0; 0, 1], D = [0, 0; 0, 0]) ${at(0)};
  Modelica.Blocks.Math.MatrixGain K(K = [1, 2; 3, 4]) ${at(60)};
end Rig;
`;

test("a wire to an imported block picks an element that is there, and the model checks (#683)", {
  skip,
  timeout: 600_000,
}, async () => {
  const tmp = tempDir("articula-wire-imported-");
  const file = path.join(tmp, "work", "Rig.mo");
  fs.mkdirSync(path.dirname(file));
  fs.writeFileSync(file, RIG);
  const { page, port, close } = await startApp(file, tmp);
  const omc = omcFrom(page, port);
  const node = (n: string) => page.locator(`.react-flow__node[data-id="${n}"]`);
  const handle = async (part: string, id: string) => {
    const b = (await node(part).locator(`.react-flow__handle[data-handleid="${id}"]`).boundingBox())!;
    return [b.x + b.width / 2, b.y + b.height / 2] as const;
  };
  const drag = async (from: [string, string], to: [string, string]) => {
    const [fx, fy] = await handle(...from);
    const [tx, ty] = await handle(...to);
    await page.mouse.move(fx, fy);
    await page.mouse.down();
    await page.mouse.move((fx + tx) / 2, (fy + ty) / 2, { steps: 5 });
    await page.mouse.move(tx, ty, { steps: 5 });
    await page.mouse.up();
  };
  const choices = async (of: string) => {
    const menu = page.getByRole("menu", { name: `Element of ${of}` });
    await menu.waitFor({ timeout: 30_000 });
    return {
      menu,
      entries: await menu
        .getByRole("menuitem")
        .evaluateAll((els) => els.map((e) => (e as HTMLElement).innerText.replace(/\s+/g, " ").trim())),
    };
  };
  const written = async (line: string) => {
    const deadline = Date.now() + 30_000;
    while (!fs.readFileSync(file, "utf8").includes(line) && !(await omc("list(Rig)")).includes(line)) {
      assert.ok(Date.now() < deadline, `no ${line}`);
      await page.waitForTimeout(200);
    }
  };
  try {
    await node("K").waitFor({ timeout: 180_000 });
    await page.locator('.react-flow__node[data-id="plant"] .react-flow__handle[data-handleid="u"]').waitFor();

    // an output's vector to a scalar input
    await drag(["table", "y"], ["g", "u"]);
    const y = await choices("table.y");
    await shot(page, "wire-imported-pick");
    assert.deepEqual(y.entries, ["y[1] free", "y[2] free"]);
    await y.menu.getByRole("menuitem", { name: /y\[1\]/ }).click();
    await written("connect(table.y[1], g.u)");

    // a scalar to an input's vector
    await drag(["step", "y"], ["plant", "u"]);
    const u = await choices("plant.u");
    assert.deepEqual(u.entries, ["u[1] free", "u[2] free"]);
    await u.menu.getByRole("menuitem", { name: /u\[1\]/ }).click();
    await written("connect(step.y, plant.u[1])");

    // two vectors, one partly taken: an element of each
    await drag(["table", "y"], ["plant", "u"]);
    await (await choices("plant.u")).menu.getByRole("menuitem", { name: /u\[2\]/ }).click();
    const rest = await choices("table.y");
    assert.deepEqual(rest.entries, ["y[1] g.u", "y[2] free"]);
    await rest.menu.getByRole("menuitem", { name: /y\[2\]/ }).click();
    await written("connect(table.y[2], plant.u[2])");

    // two vectors of one size: whole
    await drag(["plant", "y"], ["K", "u"]);
    await written("connect(plant.y, K.u)");

    const text = await omc("list(Rig)");
    assert.doesNotMatch(text, /\b(nin|nout)\b/, "no size written into a block where it is final");
    const checked = await omc("checkModel(Rig)");
    const [, equations, variables] = /has (\d+) equation\(s\) and (\d+) variable\(s\)/.exec(checked) ?? [];
    assert.ok(equations && equations === variables, `${checked} ${await omc("getErrorString()")}`);
  } finally {
    await close();
  }
});
