// In a browser, a model open: the right panel's switch, Simulate or Variables. Each side keeps its scroll and what is
// typed, Alt V shows Variables (from the Icon tab too, on the Diagram), Ctrl Alt B hides the panel. The built page
// (npm run build) talks to the stand-in for the server (tank.ts), as narrow.test.ts. Needs a Chrome or Chromium;
// skipped without it or dist/.
import assert from "node:assert/strict";
import { test } from "node:test";
import { dist, launch, shot, skipBuilt } from "./browser.ts";
import { openTank } from "./tank.ts";

test("one panel holds Simulate and Variables; each keeps its scroll and what is typed", {
  skip: skipBuilt,
  timeout: 120_000,
}, async () => {
  const browser = await launch();
  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(String(e)));
    await openTank(page, dist);
    const settle = () => page.waitForTimeout(900); // the panels' slide
    await settle();
    const panel = page.locator(".panel.simside");
    const side = (name: "Simulate" | "Variables") => panel.getByRole("radio", { name, exact: true });
    const sides = panel.locator(".panel-side");
    const scrolled = (at: number) => sides.nth(at).evaluate((e) => e.scrollTop); // of the side in view
    const filter = panel.getByRole("searchbox", { name: "Filter variables" });
    const shown = async (name: "Simulate" | "Variables") => {
      await panel.getByRole("radio", { name, exact: true, checked: true }).waitFor();
      const off = await sides.evaluateAll((all) => all.map((e) => (e as HTMLElement).inert));
      assert.deepEqual(off, name === "Simulate" ? [false, true] : [true, false], `only ${name} is in use`);
    };

    await shown("Simulate");
    // more on each side than the panel is high
    await sides.evaluateAll((all) => {
      for (const e of all) e.appendChild(document.createElement("div")).style.cssText = "flex:none;height:3000px";
    });
    await sides.first().evaluate((e) => void (e.scrollTop = 200));

    await page.keyboard.press("Alt+v");
    await shown("Variables");
    await filter.fill("tank");
    await sides.last().evaluate((e) => void (e.scrollTop = 100));
    await shot(page, "panel-variables");

    await side("Simulate").click();
    await shown("Simulate");
    assert.equal(await scrolled(0), 200);
    await side("Variables").click();
    await shown("Variables");
    assert.equal(await scrolled(1), 100);
    assert.equal(await filter.inputValue(), "tank");

    // hidden by the panel's key, and Alt V brings it back on Variables
    await side("Simulate").click();
    await page.keyboard.press("Control+Alt+b");
    await settle();
    assert.ok((await panel.boundingBox())!.width <= 40, "folded");
    await page.keyboard.press("Alt+v");
    await settle();
    assert.ok((await panel.boundingBox())!.width > 100, "open again");
    await shown("Variables");
    assert.equal(await filter.inputValue(), "tank");

    // the Icon tab has the icon's tools in its place, without the switch; Alt V goes to the Diagram
    await page.getByRole("radio", { name: "Icon", exact: true }).click();
    await side("Simulate").waitFor({ state: "detached" });
    assert.equal(await side("Variables").count(), 0);
    await page.keyboard.press("Alt+v");
    await page.getByRole("radio", { name: "Diagram", exact: true, checked: true }).waitFor();
    await shown("Variables");
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
  }
});
