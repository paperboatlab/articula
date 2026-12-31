// In a browser: Export station's ticks, one for every parameter the station can have as a property, those of a class the
// model extends too, which are changed there; and its block's plate, whose pins the keyboard and the pointer move along
// the edges. Each is written into the model as it is set. A rig's pins, which its board's wiring makes, are named. Needs
// a Chrome or Chromium (set CHROME); skipped without.
import assert from "node:assert/strict";
import fs from "node:fs";
import { test } from "node:test";
import { buildPage, launch, shot, skipPage, tempDir } from "./browser.ts";

test("Export station: a tick for each parameter that can be one, and the pins moved along the plate's edges", {
  skip: skipPage,
  timeout: 120_000,
}, async () => {
  const dir = tempDir("articula-passed-on-");
  const browser = await launch();
  try {
    const page = await browser.newPage({ viewport: { width: 620, height: 520 } });
    const url = await buildPage("passedOn", dir);
    const written = () => page.evaluate(() => (window as unknown as { written: () => unknown[] }).written());
    const ports = (...at: string[]) => ["ports", at];
    const tick = (name: string) => page.getByRole("checkbox", { name, exact: true });
    const pin = (id: string) => page.locator(".station-pin", { hasText: id });
    const at = (id: string) => pin(id).getAttribute("aria-label");
    for (const theme of ["light", "dark"]) {
      await page.goto("about:blank");
      await page.goto(`${url}#${theme}`);
      await tick("damping").waitFor();
      await shot(page, `passed-on-${theme}`);
      // the model's own, public or not, and the public ones it has from Arm: no state, and not Arm's protected one
      assert.deepEqual(await page.locator(".station-set b").allInnerTexts(), ["damping", "mass", "length"]);
      assert.deepEqual(await page.locator(".station-set small").allInnerTexts(), ["pivot", "", ""]);
      assert.equal(await page.locator(".station-set").nth(1).locator("span").innerText(), "2 kg");
      assert.deepEqual(await Promise.all(["damping", "mass", "length"].map((n) => tick(n).isChecked())), [
        true,
        false,
        true,
      ]);
      assert.ok(await tick("damping").isEnabled());
      assert.ok(await tick("length").isDisabled());
      assert.match(
        (await page.locator(".station-set").nth(2).getAttribute("title"))!,
        /It comes from Arm: change it there/,
      );
      assert.deepEqual(await written(), [], "nothing set, nothing written");

      // an input on the left, an output on the right, as they start
      assert.equal(await at("torque"), "torque: left side at 0.5");
      assert.equal(await at("angle"), "angle: right side at 0.5");
      // along the edge in steps of 0.05, across to the facing one, and round a corner: a key writes at once
      await pin("torque").focus();
      await page.keyboard.press("ArrowDown");
      assert.equal(await at("torque"), "torque: left side at 0.55");
      assert.deepEqual(await written(), [ports("torque left 55", "angle right 50", "wind top 50")]);
      await page.keyboard.press("ArrowRight");
      assert.equal(await at("torque"), "torque: right side at 0.55");
      for (let i = 0; i < 10; i++) await page.keyboard.press("ArrowDown");
      assert.equal(await at("torque"), "torque: bottom side at 0.95");
      assert.ok(await pin("torque").evaluate((e) => e === document.activeElement), "it keeps the keyboard");
      await written();
      // dragged: the nearest edge takes it, at the pointer's place in steps of 0.05, written once, as it is let go
      const plate = (await page.locator(".station-plate").boundingBox())!;
      const from = (await pin("angle").locator("i").boundingBox())!;
      await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
      await page.mouse.down();
      await page.mouse.move(plate.x + plate.width * 0.31, plate.y + 3, { steps: 5 });
      assert.deepEqual(await written(), [], "not while it is dragged");
      await page.mouse.up();
      await page.waitForFunction(() => document.querySelector('[aria-label="angle: top side at 0.3"]'));
      assert.deepEqual(await written(), [ports("torque bottom 95", "angle top 30", "wind top 50")]);
      // a press that moves nothing writes nothing
      await pin("angle").click();
      assert.deepEqual(await written(), []);

      // an inherited pin stays, and says why
      const why = "an inherited pin: the class that declares it places it";
      assert.equal(await pin("wind").getAttribute("title"), why);
      await pin("wind").focus();
      await page.keyboard.press("ArrowRight");
      assert.equal(await at("wind"), "wind: top side at 0.5");
      assert.deepEqual(await written(), []);
      await page.getByText(`wind: ${why}`).waitFor();

      await tick("damping").uncheck();
      await tick("mass").check();
      assert.deepEqual(await written(), [
        ["private", "damping", true],
        ["private", "mass", false],
      ]);
      assert.deepEqual([await tick("damping").isChecked(), await tick("mass").isChecked()], [false, true]);
      await shot(page, `passed-on-moved-${theme}`);

      // a write that fails is said, and what shows is what the model has
      await page.evaluate(() => Object.assign(window, { refuse: "Rig.mo changed outside Articula" }));
      await tick("mass").click();
      await page.getByRole("alert").getByText("Rig.mo changed outside Articula").waitFor();
      assert.ok(await tick("mass").isChecked());
    }
    // a rig: the server says which pins the station gets; or why it gets none, and then nothing says it has none
    const board = async (said: object) => {
      await page.goto("about:blank");
      await page.goto(`${url}#board=${encodeURIComponent(JSON.stringify(said))}`);
    };
    const parts = [
      { part: "motor", name: "motor.R", value: 8, unit: "Ohm" },
      { part: "motor", name: "motor.brake", value: true },
      { part: "lag", name: "lag.a[1]", value: 0.5, unit: "1" },
    ];
    await board({ inputs: {}, pins: ["D9"], outs: ["D2", "D9"], parts });
    await page.getByText("From the board: D9 in; D2, D9 out").waitFor();
    // what it sets on its parts is a setting of the station too, changed on the part
    await tick("motor.R").waitFor();
    assert.deepEqual(await page.locator(".station-set b").allInnerTexts(), ["motor.R", "motor.brake", "lag.a[1]"]);
    assert.deepEqual(await page.locator(".station-set span").allInnerTexts(), ["8 Ohm", "true", "0.5"]);
    assert.ok((await tick("motor.R").isChecked()) && (await tick("motor.R").isDisabled()));
    assert.equal(await page.locator(".station-set").first().getAttribute("title"), "Set on motor: change it there");
    await shot(page, "station-part-values");
    assert.equal(await page.getByText("No parameters.").count(), 0);
    assert.equal(await page.getByText("No pins").count(), 0);
    await board({ inputs: {}, refused: "the model has two boards" });
    await page.getByRole("alert").getByText("the model has two boards").waitFor();
    assert.equal(await page.getByText("No pins").count(), 0);
    await board({ inputs: {} }); // a board with nothing wired to it
    await page.getByText("No pins: the model has no input or output.").waitFor();
  } finally {
    await browser.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
