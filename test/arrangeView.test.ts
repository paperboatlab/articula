// Arrange and the view, in a browser: a drawing that was all in view and no longer is after a press is fitted again, else
// the view stays. Needs the built page (npm run build), the built server (npm run build:server), omc (paperboat's omc
// runtime) and a Chrome or Chromium; skipped without.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { skipServer, startApp, tempDir } from "./browser.ts";

const skip = skipServer("arrangeView.test.ts", { omc: true });

/** Parts that stand on one another: what Arrange pushes apart is many times as wide. */
const names = Array.from({ length: 16 }, (_, i) => `g${i + 1}`);
const rig = `model Rig
${names.map((n, i) => `  Modelica.Blocks.Math.Gain ${n}(k = 1) annotation(Placement(transformation(extent = {{${i * 4 - 10}, -10}, {${i * 4 + 10}, 10}})));`).join("\n")}
end Rig;
`;

async function until(what: string, right: () => Promise<boolean>) {
  for (let i = 0; i < 80; i++) {
    if (await right()) return;
    await new Promise((r) => setTimeout(r, 250));
  }
  assert.fail(what);
}

test("Arrange fits the drawing again only where it was all in view and isn't any more", {
  skip,
  timeout: 300_000,
}, async () => {
  const tmp = tempDir("articula-arrange-view-");
  const file = path.join(tmp, "work", "Rig.mo");
  fs.mkdirSync(path.dirname(file));
  fs.writeFileSync(file, rig);
  const { page, close } = await startApp(file, tmp);
  try {
    const node = (part: string) => page.locator(`.react-flow__node[data-id="${part}"]`);
    await node("g1").waitFor({ timeout: 120_000 });
    await page.waitForTimeout(1500); // the first layout settles
    const view = () => page.locator(".react-flow__viewport").evaluate((v) => (v as HTMLElement).style.transform);
    const place = () => node("g16").evaluate((n) => (n as HTMLElement).style.transform);
    const whole = () =>
      page.locator(".canvas .react-flow").evaluate((canvas) => {
        const of = canvas.getBoundingClientRect();
        return [...canvas.querySelectorAll(".react-flow__node")].every((n) => {
          const r = n.getBoundingClientRect();
          return r.left >= of.left - 1 && r.right <= of.right + 1 && r.top >= of.top - 1 && r.bottom <= of.bottom + 1;
        });
      });
    const press = async () => {
      const was = await place();
      await page.getByRole("button", { name: "Arrange", exact: true }).click();
      await until("the parts move", async () => (await place()) !== was);
      await page.waitForTimeout(600); // a fit takes 200 ms
    };
    const undo = async () => {
      const was = await place();
      await page.locator(".canvas").focus();
      await page.keyboard.press("ControlOrMeta+z");
      await until("the parts are back", async () => (await place()) !== was);
      await page.waitForTimeout(600);
    };

    assert.ok(await whole(), "it opens with everything in view");
    const opened = await view();
    await press();
    assert.ok(await whole(), "pushed out of view, the drawing is fitted again");
    const fitted = await view();
    assert.notEqual(fitted, opened);

    await undo();
    assert.equal(await view(), fitted, "undo takes back the drawing, not the view");
    await press();
    assert.equal(await view(), fitted, "it all stays in view: the view stays");

    await undo();
    const box = (await page.locator(".canvas .react-flow").boundingBox())!;
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    for (let i = 0; i < 8; i++) await page.mouse.wheel(0, -200);
    await page.waitForTimeout(600);
    assert.ok(!(await whole()), "zoomed in: not all of it is in view");
    const close_up = await view();
    await press();
    assert.equal(await view(), close_up, "a view of a part of the drawing is the user's: it stays");
  } finally {
    await close();
  }
});
