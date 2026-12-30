// What Arrange writes, in a browser: a press is one write of parts and wires together, an undo of it is one write, a
// second press writes nothing, and the model means what it did. Needs the built page (npm run build), the built server (npm run build:server), omc
// (paperboat's omc runtime) and a Chrome or Chromium; skipped without.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { opFrom, skipServer, startApp, tempDir } from "./browser.ts";

const skip = skipServer("arrangeWrite.test.ts", { omc: true });

const gain = (name: string, x: number) =>
  `  Modelica.Blocks.Math.Gain ${name}(k = 1) annotation(Placement(transformation(extent = {{${x - 10}, -10}, {${x + 10}, 10}})));`;
const RIG = `model Rig
${gain("a", 0)}
${gain("b", 6)}
${gain("c", 12)}
equation
  connect(a.y, b.u) annotation(Line(points = {{11, 0}, {-6, 0}}, color = {0, 0, 127}));
  connect(b.y, c.u) annotation(Line(points = {{17, 0}, {0, 0}}, color = {0, 0, 127}));
end Rig;
`;

async function until(what: string, right: () => Promise<boolean>) {
  for (let i = 0; i < 80; i++) {
    if (await right()) return;
    await new Promise((r) => setTimeout(r, 250));
  }
  assert.fail(what);
}

test("Arrange writes all it moves at once, and one undo takes it back at once", {
  skip,
  timeout: 300_000,
}, async () => {
  const tmp = tempDir("articula-arrange-write-");
  const file = path.join(tmp, "work", "Rig.mo");
  fs.mkdirSync(path.dirname(file));
  fs.writeFileSync(file, RIG);
  const { page, close } = await startApp(file, tmp);
  try {
    const node = (part: string) => page.locator(`.react-flow__node[data-id="${part}"]`);
    await node("a").waitFor({ timeout: 120_000 });
    await page.waitForTimeout(1500); // the first layout settles
    await page.evaluate(() => {
      const { send } = WebSocket.prototype;
      const writes: string[] = [];
      Object.assign(window, { writes });
      WebSocket.prototype.send = function (data) {
        const m = JSON.parse(String(data));
        if (/^(set_|put_back)/.test(m.op)) writes.push(m.op);
        if (m.op === "omc" && /^(add|delete|set|update)/.test(m.expr)) writes.push(m.expr);
        send.call(this, data);
      };
    });
    const writes = () => page.evaluate(() => (window as unknown as { writes: string[] }).writes.splice(0));
    const places = () =>
      Promise.all(["a", "b", "c"].map((part) => node(part).evaluate((n) => (n as HTMLElement).style.transform)));
    const arrange = page.getByRole("button", { name: "Arrange", exact: true });

    const stacked = await places();
    await arrange.click();
    await until("the parts move", async () => String(await places()) !== String(stacked));
    await page.waitForTimeout(1500);
    assert.deepEqual(await writes(), ["set_diagram"]);

    const apart = await places();
    await arrange.click();
    await page.waitForTimeout(1500);
    assert.deepEqual(await writes(), [], "a second press writes nothing");
    assert.deepEqual(await places(), apart);

    await page.locator(".canvas").focus();
    await page.keyboard.press("ControlOrMeta+z");
    await until("the parts are back", async () => String(await places()) === String(stacked));
    await page.waitForTimeout(1500);
    assert.deepEqual(await writes(), ["put_back"]);
  } finally {
    await close();
  }
});

/** A model with values to compare, its parts standing on one another. */
const SAID = `model Said
  Modelica.Blocks.Sources.Sine s(f = 1) annotation(Placement(transformation(extent = {{-10, -10}, {10, 10}})));
${gain("a", 6)}
  Modelica.Blocks.Continuous.Integrator i annotation(Placement(transformation(extent = {{2, -10}, {22, 10}})));
equation
  connect(s.y, a.u) annotation(Line(points = {{11, 0}, {-6, 0}}, color = {0, 0, 127}));
  connect(a.y, i.u) annotation(Line(points = {{17, 0}, {0, 0}}, color = {0, 0, 127}));
end Said;
`;

test("Arrange changes the drawing alone: the saved model flattens and runs as before", {
  skip,
  timeout: 600_000,
}, async () => {
  const tmp = tempDir("articula-arrange-means-");
  const file = path.join(tmp, "work", "Said.mo");
  fs.mkdirSync(path.dirname(file));
  fs.writeFileSync(file, SAID);
  const { page, port, close } = await startApp(file, tmp);
  try {
    await page.locator('.react-flow__node[data-id="s"]').waitFor({ timeout: 120_000 });
    await page.waitForTimeout(1500);
    const op = opFrom(page, port);
    /** The flat model and a run, of what the file says. */
    const means = async () => {
      await op("open", { file });
      const { text } = await op<{ text: string }>("instantiate_model", { model: "Said" });
      const run = await op<{ t: number[]; series: Record<string, number[]> }>("simulate", {
        model: "Said",
        stop: 1,
        intervals: 50,
        tolerance: 1e-6,
      });
      return { flat: text, t: run.t, series: run.series };
    };
    const before = await means();
    assert.ok(before.series["i.y"]?.some((v) => v !== 0));
    await page.getByRole("button", { name: "Arrange", exact: true }).click();
    await page.waitForTimeout(1500);
    await page.keyboard.press("ControlOrMeta+s");
    await until("the file is written", async () => fs.readFileSync(file, "utf8") !== SAID);
    assert.deepEqual(await means(), before);
  } finally {
    await close();
  }
});
