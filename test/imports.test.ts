// End to end in a browser: matrices of more than one row, typed into a part's parameters and brought by Import ▸ Data
// table and Linear model, and data files of every size. Needs the built page (npm run build), the built server (npm run
// build:server), omc (paperboat's omc runtime) and a Chrome or Chromium; skipped without.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import type { Page } from "playwright-core";
import { omcFrom, skipServer, startApp, tempDir } from "./browser.ts";

const skip = skipServer("imports.test.ts", { omc: true });

const PLANT = `model Plant "A plant"
  Modelica.Blocks.Continuous.StateSpace own(A = [1], B = [1], C = [1], D = [0]) annotation(
    Placement(transformation(extent = {{-10, -10}, {10, 10}})));
end Plant;
`;

test("a matrix keeps its rows, typed or imported, and a data file comes in whole or not at all", {
  skip,
  timeout: 280_000,
}, async () => {
  const tmp = tempDir("articula-imports-");
  const file = path.join(tmp, "work", "Plant.mo");
  const write = (name: string, text: string) => fs.writeFileSync(path.join(tmp, "work", name), text);
  fs.mkdirSync(path.dirname(file));
  fs.writeFileSync(file, PLANT);
  write("run.csv", "time,u\n0,0\n0.5,1\n1,-2.5\n");
  const long = Array.from({ length: 12_000 }, (_, i) => [`${i / 100}`, `${(i * 7919) % 1000}.25`]);
  write("long.csv", `time,u\n${long.map((r) => r.join(",")).join("\n")}\n`);
  write("huge.csv", `time,u\n${"0,1\n".repeat((16 << 20) / 4)}`);
  // as a spreadsheet writes headings on two lines
  write("two-lines.csv", '\uFEFF"time\r\n(s)","speed\r\n(rad/s)"\r\n0,1\r\n1,2.5\r\n');
  write("design.toml", "A = [[0, 1], [-2, -3]]\nB = [[0], [1]]\nC = [[1, 0]]\nD = [[0]]\n");
  write("cut.toml", "A = [[0, 1], [-2, -3]]\nB = [[0], [1]]\nC = [[1, 0]]\nD = []\n");
  const { page, port, close } = await startApp(file, tmp);
  const omc = omcFrom(page, port);
  const value = async (of: string) => JSON.parse(await omc(`getComponentModifierValue(Plant, ${of})`)) as string;
  const node = (part: string) => page.locator(`.react-flow__node[data-id="${part}"]`);
  const dialog = page.getByRole("dialog");
  const bring = async (page: Page, kind: string, name: string, read: string | RegExp) => {
    await page.locator('[data-menu="model"]').click();
    await page.locator(".menu-item", { hasText: "Import" }).first().hover();
    await page.getByRole("menuitem", { name: kind }).click();
    await dialog.getByRole("button", { name: "File", exact: true }).click();
    await page.getByRole("menu", { name: "File" }).getByText(name, { exact: true }).click();
    await dialog.getByText(read).first().waitFor();
    await dialog
      .getByRole("button", { name: /^Import\b/ })
      .last()
      .click();
  };
  const brought = async (part: string) => {
    await dialog.waitFor({ state: "hidden", timeout: 60_000 });
    await node(part).waitFor({ timeout: 60_000 });
  };
  try {
    await node("own").waitFor({ timeout: 120_000 });
    const rows = "[0, 1; -2, -3]";

    // typed
    await node("own").dblclick();
    const field = dialog.getByLabel("A", { exact: true });
    await field.fill("[0, 1; -2, -3");
    await field.press("Enter");
    await dialog.getByRole("alert").getByText("a bracket or a quote isn't closed in [0, 1; -2, -3").waitFor();
    assert.equal(await value("own.A"), "[1]");
    await field.fill(rows);
    await field.press("Enter");
    await dialog.waitFor({ state: "hidden" });
    assert.equal(await value("own.A"), rows);

    // brought by a file, in the middle of the view: here one that somebody moved away from the parts
    const canvas = (await page.locator(".react-flow").boundingBox())!;
    const [right, bottom] = [canvas.x + canvas.width, canvas.y + canvas.height];
    await page.mouse.move(canvas.x + 40, canvas.y + 90);
    await page.mouse.down();
    await page.mouse.move(right - 40, bottom - 90, { steps: 8 });
    await page.mouse.up();
    await bring(page, "Data table", "run.csv", "Time is the first (time)");
    await brought("table");
    const at = (await node("table").boundingBox())!;
    const off = [at.x + at.width / 2 - (canvas.x + right) / 2, at.y + at.height / 2 - (canvas.y + bottom) / 2];
    assert.ok(Math.hypot(...off) < 40, `the imported part is ${off} from the middle of the view`);
    assert.equal(await value("table.table"), "[0, 0; 0.5, 1; 1, -2.5]");
    await bring(page, "Linear model", "design.toml", `A = ${rows}`);
    await brought("design");
    for (const [name, right] of Object.entries({ A: rows, B: "[0; 1]", C: "[1, 0]", D: "[0]" }))
      assert.equal(await value(`design.${name}`), right, name);
    await bring(page, "Data table", "long.csv", "Time is the first (time)");
    await brought("table2");
    assert.equal(await value("table2.table"), `[${long.map((r) => r.join(", ")).join("; ")}]`);
    // each import on free room: none lies on another
    const boxes = await Promise.all(["table", "design", "table2"].map(async (n) => (await node(n).boundingBox())!));
    for (const [i, a] of boxes.entries())
      for (const b of boxes.slice(i + 1))
        assert.ok(
          a.x + a.width <= b.x || b.x + b.width <= a.x || a.y + a.height <= b.y || b.y + b.height <= a.y,
          `two imports lie on each other: ${JSON.stringify(boxes)}`,
        );

    // what can't come in whole leaves nothing behind
    const parts = ["design", "own", "table", "table2"];
    for (const [kind, name, read, why] of [
      ["Data table", "huge.csv", /^huge\.csv is too large: 16\.1 MB/, "huge.csv is too large: 16.1 MB"],
      ["Linear model", "cut.toml", "D = []", "OpenModelica can't read the value"],
    ] as const) {
      await bring(page, kind, name, read);
      await page.locator(".toast", { hasText: "Import failed" }).getByText(why).waitFor();
      await page.keyboard.press("Escape");
      await dialog.waitFor({ state: "hidden" });
      const there = await page
        .locator(".react-flow__node")
        .evaluateAll((all) => all.map((n) => n.getAttribute("data-id")));
      assert.deepEqual(there.sort(), parts, name);
      assert.doesNotMatch(await omc("list(Plant)"), / cut| table3/);
    }

    // one Ctrl Z takes one import back, and what is saved has the rows
    await page.keyboard.press("ControlOrMeta+z");
    await node("table2").waitFor({ state: "detached" });
    await page.keyboard.press("ControlOrMeta+s");
    await page.waitForFunction(() => !document.title.startsWith("●"));
    const text = fs.readFileSync(file, "utf8");
    assert.ok(text.includes(`design(A = ${rows}, B = [0; 1], C = [1, 0], D = [0])`), text);
    assert.ok(text.includes("table = [0, 0; 0.5, 1; 1, -2.5]"), text);
    assert.ok(text.includes(`own(A = ${rows}, B = [1], C = [1], D = [0])`), text);

    // a heading with a line break (paperboat-ui#820)
    await bring(page, "Data table", "two-lines.csv", "Time is the first (time (s))");
    await brought("table2");
    assert.equal(await value("table2.table"), "[0, 1; 1, 2.5]");
  } finally {
    await close();
  }
});
