// In a browser: Ctrl K in the built page (tank.ts stands in for the server, with four parts in its library). With
// nothing typed it is the first steps; a part is found by the word people use, says what it is in its library's own
// words, and Enter puts it in the model; then it is there under Lately. Needs a Chrome or Chromium (set CHROME); skipped without.
import assert from "node:assert/strict";
import { test } from "node:test";
import { dist, launch, shot, skipBuilt } from "./browser.ts";
import { openTank, reply } from "./tank.ts";

const BASIC = "Modelica.Electrical.Analog.Basic";
const SENSOR = "Modelica.Electrical.Analog.Sensors.VoltageSensor";
const PARTS = [`${BASIC}.Resistor`, `${BASIC}.Capacitor`, `${BASIC}.Ground`, SENSOR];

test("Ctrl K finds a part by the word people use, says what it is, and Enter adds it to the model", {
  skip: skipBuilt,
  timeout: 120_000,
}, async () => {
  const browser = await launch();
  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    const added: string[] = [];
    await openTank(page, dist, (m) => {
      const omc = m.op === "omc" ? (m.expr ?? "") : "";
      if (omc === "getClassNames(Modelica, recursive=true)") return `{${PARTS.join(",")}}`;
      if (omc === `getClassComment(${SENSOR})`) return '"Sensor to measure the voltage between two pins"';
      if (omc.startsWith("addComponent(")) added.push(omc);
      return reply(m);
    });
    const shoot = async (name: string) => {
      if (!process.env.PB_SHOTS) return;
      for (const colorScheme of ["light", "dark"] as const) {
        await page.emulateMedia({ colorScheme });
        await page.waitForTimeout(400); // the panel's fade
        await shot(page, `${name}-${colorScheme}`);
      }
      await page.emulateMedia({ colorScheme: "light" });
    };
    // each row's name, without the word that found it or the package beside it
    const names = () =>
      page.locator("#pb-search-list [role=option]").evaluateAll((els) =>
        els.map((e) => {
          const name = e.children[1].cloneNode(true) as Element;
          for (const s of name.querySelectorAll("small")) s.remove();
          return name.textContent!.trim();
        }),
      );
    // the names of the rows under a heading
    const under = (heading: string) =>
      page.locator("#pb-search-list").evaluate((list, heading) => {
        const out: string[] = [];
        let on = false;
        for (const e of list.querySelectorAll(".search-group, [role=option]"))
          if (e.matches(".search-group")) on = e.textContent === heading;
          else if (on) out.push(e.children[1].firstChild!.textContent!.trim());
        return out;
      }, heading);
    const box = page.locator(".search-box").getByRole("combobox");
    await page.keyboard.press("ControlOrMeta+k");
    await page.getByRole("option", { name: "Resistor" }).waitFor();
    assert.deepEqual(await names(), ["Resistor", "Simulate", "Libraries…", "Help…"], "the first steps");
    await shoot("search-start");

    await box.fill("voltmeter");
    await page.getByText("Sensor to measure the voltage between two pins").waitFor();
    assert.equal((await names())[0], "VoltageSensor");
    await shoot("search-part");

    await box.fill("earth");
    assert.equal((await names())[0], "Ground");
    await page.keyboard.press("Enter");
    await box.waitFor({ state: "detached" });
    for (let i = 0; i < 50 && !added.length; i++) await page.waitForTimeout(100);
    assert.match(added[0] ?? "", /^addComponent\(\w+, Modelica\.Electrical\.Analog\.Basic\.Ground, Tank, /);

    await page.keyboard.press("ControlOrMeta+k");
    await box.waitFor();
    assert.deepEqual(await under("Lately"), ["Ground"], "the part just added comes back");
    assert.deepEqual(await under("First steps"), ["Resistor", "Simulate", "Libraries…", "Help…"]);
    await shoot("search-lately");
    assert.deepEqual(errors, [], "no error in the page");
  } finally {
    await browser.close();
  }
});
