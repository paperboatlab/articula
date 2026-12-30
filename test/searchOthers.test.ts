// Ctrl K and quick add also find the parts of installed libraries and the folder's own models: listed by the server from
// their text, so omc reads a library only when a part of it is placed. The built page (npm run build) against tank.ts's
// stand-in for the server. Needs a Chrome or Chromium; skipped without it or dist/.
import assert from "node:assert/strict";
import { test } from "node:test";
import type { Page, WebSocketRoute } from "playwright-core";
import { dist, launch, shot, skipBuilt } from "./browser.ts";
import { HELD, openTank, reply } from "./tank.ts";

const MSL = "Modelica.Electrical.Analog.Basic.Resistor";

type Asked = { id: number; op: string; expr?: string; class?: string; versions?: Record<string, string> };

/** Tank open in a folder with a few models of its own, on a server with one installed library. `calls`: what the window
 *  asked that reads or changes anything; `uses`: what Tank's uses() names; `folder`: what the folder holds. */
async function open(page: Page, uses: { name: string; version: string }[] = []) {
  const calls: string[] = [];
  const loaded = new Set<string>();
  const folder = {
    parts: [
      ["Pump", "Moves water"],
      ["Resistor", "The folder's own"],
      ["Rig", "Holds the tank"],
      ["Tank", ""],
    ],
    holds: { Rig: ["Tank"] } as Record<string, string[]>,
  };
  const held = new Set<string>();
  // what is left unanswered, with the connection it was asked on
  const unanswered: { q: Asked; on: WebSocketRoute }[] = [];
  let asking: WebSocketRoute | undefined;
  const answerOf = (q: Asked): unknown => {
    const expr = q.op === "omc" ? q.expr! : "";
    const restriction = /^getClassRestriction\((.+)\)$/.exec(expr)?.[1];
    if (restriction) {
      const top = restriction.split(".")[0];
      const unread = (top === "Buildings" || folder.parts.some(([c]) => c === top)) && top !== "Tank";
      return unread && !loaded.has(top) ? '""' : '"model"';
    }
    const read = /^loadModel\((\w+)(.*)\)$/.exec(expr);
    if (read) {
      calls.push(expr);
      loaded.add(read[1]);
      return "true";
    }
    if (expr.startsWith("addComponent(")) calls.push(expr);
    switch (q.op) {
      case "library_parts":
        calls.push(`library_parts ${JSON.stringify(q.versions)}`);
        return {
          libraries: [
            {
              name: "Buildings",
              version: q.versions?.Buildings ?? "2.0.0",
              versions: ["1.0.0", "2.0.0"],
              parts: [
                ["Buildings.Examples.Demo", "a demo"],
                ["Buildings.Fluid.Resistor", "A library's own"],
                ["Buildings.Fluid.Vessel", "A vessel of water"],
                ["Buildings.Interfaces.Base", ""],
              ],
            },
          ],
        };
      case "folder_parts":
        return folder;
      case "load_part":
        calls.push(`load_part ${q.class}`);
        loaded.add(q.class!);
        return {};
      case "tree":
        return {
          root: "/w",
          entries: folder.parts.map(([name]) => ({
            name,
            path: `/w/${name}.mo`,
            kind: "class",
            classKind: "model",
            depth: 0,
          })),
        };
      case "uses":
        return uses;
      case "icon":
        return {
          icon: { g: [{ t: "rect", x: 10, y: 25, w: 80, h: 50 }] },
          art: [{ extent: [-100, -100, 100, 100], g: [{ t: "Rectangle", extent: [-70, -30, 70, 30] }] }],
          connectors: {},
        };
      default:
        return reply(q);
    }
  };
  await openTank(
    page,
    dist,
    (m) => {
      const q = m as Asked;
      if (!held.has(q.expr ?? q.op)) return answerOf(q);
      unanswered.push({ q, on: asking! });
      return HELD;
    },
    "",
    (ws) => {
      const listen = ws.onMessage.bind(ws);
      ws.onMessage = (handler) => listen((raw) => ((asking = ws), handler(raw)));
    },
  );
  const answer = (what: string) => {
    held.delete(what);
    for (const { q, on } of unanswered.splice(0)) on.send(JSON.stringify({ id: q.id, ok: true, result: answerOf(q) }));
  };
  return { calls, folder, held, answer };
}

const row = (page: Page, cls: string) => page.locator(`[id="pb-search-${cls}"]`);
const parts = (page: Page) =>
  page.locator(".search-row").evaluateAll((rows) =>
    rows
      .filter((r) => r.querySelector(".part-mark"))
      .map((r) => r.id.slice("pb-search-".length))
      .filter(Boolean),
  );
const type = (page: Page, words: string) => page.locator(".search input").fill(words);
async function search(page: Page, words: string, waitFor: string) {
  await page.keyboard.press("ControlOrMeta+k");
  await type(page, words);
  await row(page, waitFor).waitFor();
}
async function until(page: Page, ok: () => boolean, what: string) {
  for (const end = Date.now() + 15_000; !ok(); await page.waitForTimeout(20)) assert.ok(Date.now() < end, what);
}

test("installed libraries' and the folder's parts are found, with sentence and package, the folder's first", {
  skip: skipBuilt,
  timeout: 90_000,
}, async () => {
  const browser = await launch();
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(String(e)));
    const { calls } = await open(page);

    await search(page, "resistor", "Buildings.Fluid.Resistor");
    assert.deepEqual(await parts(page), ["Resistor", "Buildings.Fluid.Resistor", MSL]);
    const library = row(page, "Buildings.Fluid.Resistor");
    assert.match(await library.locator(".search-icon + span").innerText(), /Resistor\s*Buildings\.Fluid/);
    await library.locator(".part-mark .icon-art").waitFor();
    await library.hover();
    await page.getByText("A library's own").first().waitFor();
    await shot(page, "search-others");

    // only what can be placed: no demo, no base of an interface, not the open model and not one that holds it
    await type(page, "demo");
    await page.waitForTimeout(300);
    assert.deepEqual(await parts(page), []);
    await type(page, "tank");
    await page.waitForTimeout(300);
    assert.deepEqual(await parts(page), []);
    // a word of a sentence finds it
    await type(page, "water");
    await row(page, "Pump").waitFor();
    assert.deepEqual(await parts(page), ["Pump", "Buildings.Fluid.Vessel"]);
    assert.ok(!calls.some((c) => c.startsWith("loadModel") || c.startsWith("load_part")), "a search reads nothing");

    // quick add has the same
    await page.keyboard.press("Escape");
    await page.locator(".canvas").focus();
    await page.keyboard.press("/");
    await type(page, "vessel");
    await row(page, "Buildings.Fluid.Vessel").waitFor();
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
  }
});

test("placing a library's part has omc read the library, saying so; a folder's part has its file read", {
  skip: skipBuilt,
  timeout: 90_000,
}, async () => {
  const browser = await launch();
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    const { calls, held, answer } = await open(page);

    held.add("loadModel(Buildings)");
    await search(page, "vessel", "Buildings.Fluid.Vessel");
    await page.keyboard.press("Enter");
    await page.getByText("Reading Buildings…").waitFor();
    assert.ok(!calls.some((c) => c.startsWith("addComponent(")), "nothing is placed before it is read");
    answer("loadModel(Buildings)");
    const placed = (cls: string) => calls.some((c) => c.startsWith("addComponent(") && c.includes(`, ${cls}, Tank`));
    await until(page, () => placed("Buildings.Fluid.Vessel"), "placed");
    await page.getByText("Reading Buildings…").waitFor({ state: "detached" });

    await search(page, "pump", "Pump");
    await page.keyboard.press("Enter");
    await until(page, () => placed("Pump"), "placed");
    assert.ok(calls.indexOf("load_part Pump") >= 0, "its file was read first");
  } finally {
    await browser.close();
  }
});

test("the version that the model's uses() names is listed and read", { skip: skipBuilt, timeout: 90_000 }, async () => {
  const browser = await launch();
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    const { calls } = await open(page, [{ name: "Buildings", version: "1.0.0" }]);
    await until(page, () => calls.includes('library_parts {"Buildings":"1.0.0"}'), `listed: ${calls}`);
    await search(page, "vessel", "Buildings.Fluid.Vessel");
    await page.keyboard.press("Enter");
    await until(page, () => calls.includes('loadModel(Buildings, {"1.0.0"})'), `read: ${calls}`);
  } finally {
    await browser.close();
  }
});

test("a folder's models follow Files: a renamed one is right without opening it again", {
  skip: skipBuilt,
  timeout: 90_000,
}, async () => {
  const browser = await launch();
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    const { folder } = await open(page);
    await search(page, "pump", "Pump");
    await page.keyboard.press("Escape");
    folder.parts[0] = ["Mill", "Grinds"];
    await page.evaluate(() => window.dispatchEvent(new Event("focus"))); // Files looks at the folder again
    await search(page, "mill", "Mill");
    await type(page, "pump");
    await row(page, "Pump").waitFor({ state: "detached" });
  } finally {
    await browser.close();
  }
});
