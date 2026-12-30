// A search over large libraries is a long list, which takes the kit a moment to index. Articula has it indexed as the
// parts come from the server and again when another row changes, so that Ctrl K lists what is typed at once. Enter
// pressed before that list is drawn runs what was typed all the same. The built page (npm run build) against tank.ts's
// stand-in for the server. Needs a Chrome or Chromium; skipped without it or dist/.
import assert from "node:assert/strict";
import { test } from "node:test";
import type { Page, WebSocketRoute } from "playwright-core";
import { dist, launch, skipBuilt } from "./browser.ts";
import { HELD, openTank, reply } from "./tank.ts";

const WIDGETS = Array.from({ length: 12_000 }, (_, i) => `Modelica.Blocks.Sources.Widget${i}`);

/** Opens Ctrl K, types `query` and reads the rows before the page has done anything else; closes it again. */
async function atOnce(page: Page, query: string): Promise<string[]> {
  await page.keyboard.press("ControlOrMeta+k");
  const rows = await page.evaluate(async (query) => {
    const input = document.querySelector<HTMLInputElement>(".search input")!;
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, query);
    input.dispatchEvent(new Event("input", { bubbles: true }));
    await null;
    return [...document.querySelectorAll(".search-row")].map((r) => r.id);
  }, query);
  while (await page.locator(".search").count()) await page.keyboard.press("Escape");
  return rows;
}

test("a long search list is indexed before Ctrl K opens, and again when a row changes", {
  skip: skipBuilt,
  timeout: 90_000,
}, async () => {
  const browser = await launch();
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(String(e)));
    let listed = false;
    // Paperboat's list has another app, which the search lists too
    const apps = [{ id: "app:malachite", kind: "app", label: "Malachite", installed: true }];
    await openTank(page, dist, (m) => {
      const { op } = m as { op: string };
      if (op === "list") return apps;
      if (op !== "parts") return reply(m);
      listed = true;
      return { names: WIDGETS };
    });
    while (!listed) await page.waitForTimeout(100);
    // half a second without a change, then the index, in slices
    await page.waitForTimeout(4000);
    const widget = (i: number) => `pb-search-${WIDGETS[i]}`;
    assert.ok((await atOnce(page, "widget11999")).includes(widget(11999)), "indexed as the parts came");

    // a file chosen in Files turns on the command that makes a package of it
    await page.getByRole("tab", { name: "Files" }).click();
    await page.getByRole("treeitem", { name: /Tank/ }).click({ modifiers: ["ControlOrMeta"] });
    await page.waitForTimeout(4000);
    assert.ok((await atOnce(page, "widget11998")).includes(widget(11998)), "indexed again for the command");
    await page.keyboard.press("ControlOrMeta+k");
    await page.locator(".search input").fill("package");
    const make = page.locator('[id="pb-search-package.make"]');
    await make.waitFor();
    assert.equal(await make.getAttribute("aria-disabled"), null, "the chosen file turned it on");
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
  }
});

// The box keeps the rows from before while a long list is indexed in slices. This holds the slices' timers (setTimeout
// with no time) from hold() on, so that drain() and a key can run in one task: the list indexed, and not drawn yet.
const TIMERS = `
  const later = window.setTimeout.bind(window);
  let held;
  window.setTimeout = (run, ms, ...more) => (held && !ms ? -held.push(() => run(...more)) : later(run, ms, ...more));
  window.hold = () => (held = []);
  window.drain = () => { while (held.length) held.shift()(); };
  window.release = () => { drain(); held = undefined; };
`;

test("Enter pressed before the rows for what is typed are drawn runs one of those, not one that still stands", {
  skip: skipBuilt,
  timeout: 90_000,
}, async () => {
  const browser = await launch();
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    await page.addInitScript(TIMERS);
    const asked: number[] = [];
    const added: string[] = [];
    let socket!: WebSocketRoute;
    await openTank(
      page,
      dist,
      (m) => {
        if (m.expr?.startsWith("addComponent")) added.push(m.expr);
        if (m.op !== "parts") return reply(m);
        asked.push(m.id);
        return HELD;
      },
      "",
      (ws) => (socket ??= ws), // the first connection asks for the parts; others open beside it
    );
    while (!asked.length) await page.waitForTimeout(100);
    // the long list comes now. With nothing typed, the box starts with the Resistor
    await page.evaluate("hold()");
    const names = ["Modelica.Electrical.Analog.Basic.Resistor", ...WIDGETS];
    for (const id of asked) socket.send(JSON.stringify({ id, ok: true, result: { names } }));
    await page.waitForTimeout(2000);
    await page.keyboard.press("ControlOrMeta+k");
    await page.keyboard.type("Show the flat model");
    assert.match(await page.locator(".search-row").first().innerText(), /Resistor/, "the rows from before still stand");
    await page.evaluate(`
      drain();
      document.querySelector(".search input").dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    `);
    await page.evaluate("release()");
    const flat = page.getByRole("textbox", { name: "Flat Modelica" }).getByText("class Tank");
    await flat.waitFor({ timeout: 15_000 }).catch(() => undefined);
    assert.deepEqual(added, [], "no part was added");
    assert.ok(await flat.isVisible(), "the flat model shows");
  } finally {
    await browser.close();
  }
});
