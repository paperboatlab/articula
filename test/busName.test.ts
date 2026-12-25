// End to end in a browser: a wire let go on a bus asks the signal's name there, and the file gets a plain connect.
// Needs the built page (npm run build), the built server (npm run build:server), omc (paperboat's omc runtime) and a
// Chrome or Chromium; skipped without.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { skipServer, startApp, tempDir } from "./browser.ts";

const skip = skipServer("busName.test.ts", { omc: true });

const at = (x: number, y = 0) =>
  `annotation(Placement(transformation(origin = {${x}, ${y}}, extent = {{-10, -10}, {10, 10}})))`;
const DRIVE = `model Drive "Signals of a drive"
  SignalBus bus ${at(20)};
  Modelica.Blocks.Sources.Constant k(k = 1) ${at(-60, 40)}; // the set point
  Modelica.Blocks.Sources.Constant q(k = 2) ${at(-60, -40)};
  Modelica.Blocks.Math.Gain g(k = 2) ${at(90, 40)};
  Modelica.Blocks.Math.MultiSum sum(nu = 1) ${at(90, -40)};
  PlantBus plant ${at(20, -90)};
  Sensor s ${at(-60, -90)};
equation
  connect(s.bus, plant);
  connect(q.y, sum.u[1]); // by hand
end Drive;

model Sensor "It puts the heat into its bus"
  PlantBus bus ${at(100)};
  Modelica.Blocks.Sources.Constant hot(k = 3) ${at(0)};
equation
  connect(hot.y, bus.heat);
  annotation(Icon(graphics = {Rectangle(extent = {{-100, 100}, {100, -100}})}));
end Sensor;

expandable connector PlantBus
  extends Modelica.Icons.SignalBus;
  Real torque;
end PlantBus;

expandable connector SignalBus
  extends Modelica.Icons.SignalBus;
end SignalBus;
`;

test("a wire let go on a bus asks the signal's name there", { skip, timeout: 600_000 }, async (t) => {
  const tmp = tempDir("articula-bus-name-");
  const file = path.join(tmp, "work", "Drive.mo");
  fs.mkdirSync(path.dirname(file));
  fs.writeFileSync(file, DRIVE);
  const { page, close } = await startApp(file, tmp);
  const node = (n: string) => page.locator(`.react-flow__node[data-id="${n}"]`);
  const handle = async (part: string, id: string) => {
    // a port that a wire goes in and out of has a handle for each, one on the other
    const b = (await node(part).locator(`.react-flow__handle[data-handleid="${id}"]`).first().boundingBox())!;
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
  const card = page.getByRole("dialog", { name: "Name in the bus" });
  const field = card.getByRole("textbox", { name: "Name in the bus" });
  const connect = card.getByRole("button", { name: "Connect" });
  const gone = () => card.waitFor({ state: "detached" });
  const wire = (id: string) => page.locator(`.react-flow__edge[data-id="${id}"]`);
  const wires = () => page.locator(".react-flow__edge").count();
  const chosen = () =>
    field.evaluate((e: HTMLInputElement) => e.value.slice(e.selectionStart ?? 0, e.selectionEnd ?? 0));
  /** The file, once what was drawn is saved. */
  const saved = async (is: string) => {
    await page.keyboard.press("ControlOrMeta+s");
    const deadline = Date.now() + 30_000;
    while (fs.readFileSync(file, "utf8") !== is && Date.now() < deadline) await page.waitForTimeout(200);
    assert.equal(fs.readFileSync(file, "utf8"), is);
  };
  const with_ = (...lines: string[]) =>
    DRIVE.replace(" // by hand\n", (hand) => `${hand}${lines.map((line) => `  ${line}\n`).join("")}`);
  try {
    page.setDefaultTimeout(30_000);
    await node("sum").waitFor({ timeout: 180_000 });
    await wire("q.y|sum.u[1]").waitFor({ state: "attached" });
    await page.waitForTimeout(1000); // the view is fitted to the model once

    await t.test("the field has the port's name, and says why a name can't be one", async () => {
      await drag(["k", "y"], ["bus", "bus"]);
      await card.waitFor();
      assert.match(await card.innerText(), /^Connect k\.y to bus\n/);
      assert.equal(await chosen(), "y");
      assert.doesNotMatch(await card.innerText(), /In it already/);
      await page.keyboard.type("2nd");
      await card.getByText("a signal name starts with a letter or _ and holds letters, digits and _").waitFor();
      assert.equal(await connect.isDisabled(), true);
      await page.keyboard.press("Enter");
      await field.fill("end");
      await card.getByText("end is a word of Modelica's own").waitFor();
      assert.equal(await wires(), 2);
    });

    await t.test("Escape, or a press outside, takes the wire back", async () => {
      await page.keyboard.press("Escape");
      await gone();
      await drag(["k", "y"], ["bus", "bus"]);
      await card.waitFor();
      const canvas = (await page.locator(".canvas").boundingBox())!;
      await page.mouse.click(canvas.x + canvas.width / 2, canvas.y + 12);
      await gone();
      await page.waitForTimeout(500);
      assert.equal(await wires(), 2);
      await saved(DRIVE);
    });

    await t.test("Enter connects, and one Ctrl Z takes the name and the wire together", async () => {
      await drag(["k", "y"], ["bus", "bus"]);
      await card.waitFor();
      await page.keyboard.type("speed");
      await page.keyboard.press("Enter");
      await gone();
      await wire("k.y|bus.speed").waitFor({ state: "attached" });
      await saved(with_("connect(k.y, bus.speed);"));
      await page.keyboard.press("ControlOrMeta+z");
      await wire("k.y|bus.speed").waitFor({ state: "detached" });
      await saved(DRIVE);
      await page.keyboard.press("ControlOrMeta+Shift+z");
      await wire("k.y|bus.speed").waitFor({ state: "attached" });
    });

    await t.test("a name the bus has is offered, and joins that signal", async () => {
      await drag(["q", "y"], ["bus", "bus"]);
      await card.waitFor();
      assert.match(await card.innerText(), /In it already: speed/);
      await field.fill("speed");
      await card.getByText("speed comes from k.y already").waitFor();
      assert.equal(await connect.isDisabled(), true);
      await card.getByRole("button", { name: "Cancel" }).click();
      await gone();
      // and from the bus to an input, which takes it
      await drag(["bus", "bus"], ["g", "u"]);
      await card.waitFor();
      assert.match(await card.innerText(), /^Connect g\.u to bus\n/);
      await card.getByRole("button", { name: "speed", exact: true }).click();
      await card.getByText("joins speed, which k.y is wired to").waitFor();
      await connect.click();
      await wire("bus.speed|g.u").waitFor({ state: "attached" });
      await saved(with_("connect(k.y, bus.speed);", "connect(bus.speed, g.u);"));
    });

    await t.test("what the bus's class declares, and what a part wires in it, is in it too", async () => {
      await drag(["k", "y"], ["plant", "plant"]);
      await card.waitFor();
      assert.match(await card.innerText(), /In it already: torque, heat/);
      await field.fill("heat");
      await card.getByText("heat comes from s.hot.y already").waitFor();
      await field.fill("torque");
      await card.getByText("joins torque, which the bus has already").waitFor();
      await page.keyboard.press("Escape");
      await gone();
    });

    await t.test("an array's element is picked first, and its size and the wire are one step", async () => {
      await drag(["bus", "bus"], ["sum", "u"]);
      await page
        .getByRole("menu", { name: "Element of sum.u" })
        .getByRole("menuitem", { name: /\+ u\[2\]/ })
        .click();
      await card.waitFor();
      assert.match(await card.innerText(), /^Connect sum\.u\[2\] to bus\n/);
      assert.equal(await chosen(), "u");
      await page.keyboard.press("Enter");
      await wire("bus.u|sum.u[2]").waitFor({ state: "attached" });
      const two = with_("connect(k.y, bus.speed);", "connect(bus.speed, g.u);", "connect(bus.u, sum.u[2]);");
      await saved(two.replace("sum(nu = 1)", "sum(nu = 2)"));
      await page.keyboard.press("ControlOrMeta+z");
      await wire("bus.u|sum.u[2]").waitFor({ state: "detached" });
      await saved(with_("connect(k.y, bus.speed);", "connect(bus.speed, g.u);"));
    });
  } finally {
    await close();
  }
});
