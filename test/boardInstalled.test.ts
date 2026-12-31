// In a browser: the server says that the installed boards' parts are other ones (a toolkit installed, updated or removed
// while the window is open). The part on the diagram is drawn again, and the Library lists the boards there are by now. A
// new board placed from the Library is called after the board, not by a letter and a number. The built page (npm run
// build) against tank.ts's stand-in. Needs a Chrome or Chromium; skipped without it or dist/.
import assert from "node:assert/strict";
import { test } from "node:test";
import type { WebSocketRoute } from "playwright-core";
import { dist, launch, skipBuilt } from "./browser.ts";
import { openTank, reply } from "./tank.ts";

const INSTANCE = {
  name: "Tank",
  elements: [
    {
      $kind: "component",
      name: "uno",
      type: { name: "PaperboatHardware.RoverUno", restriction: "model" },
      annotation: {
        Placement: {
          transformation: {
            origin: [0, 0],
            extent: [
              [-10, -10],
              [10, 10],
            ],
          },
        },
      },
    },
  ],
};
const PICTURE = { size: [300, 200], shapes: [{ rect: [0, 0, 300, 200], look: "board" }], pins: [] };

test("a board installed while the window is open: its part is drawn and listed by itself", {
  skip: skipBuilt,
  timeout: 60_000,
}, async () => {
  const browser = await launch();
  try {
    const page = await browser.newPage({ viewport: { width: 1400, height: 900 } });
    let installed = false; // a second toolkit, and a picture for the first board's part
    const asked: string[] = [];
    const sockets: WebSocketRoute[] = []; // the page's own, and those it asks aside on
    await openTank(
      page,
      dist,
      (m) => {
        const expr = m.expr ?? "";
        asked.push(expr);
        const pkg = (m as { package?: string }).package;
        if (expr === "getModelInstance(Tank)") return JSON.stringify(JSON.stringify(INSTANCE));
        if (expr === "getClassNames()") return "{PaperboatHardware}";
        if (expr === "getClassNames(PaperboatHardware)") return installed ? "{EspC3, RoverUno}" : "{RoverUno}";
        if (expr === "getClassRestriction(PaperboatHardware)") return '"package"';
        if (m.op === "parts" && pkg === "PaperboatHardware")
          return { names: ["PaperboatHardware.RoverUno", ...(installed ? ["PaperboatHardware.EspC3"] : [])] };
        if (m.op === "library_parts")
          return {
            libraries: [
              { name: "PaperboatHardware", version: "", versions: [""], parts: [["PaperboatHardware.EspC3", ""]] },
            ],
          };
        if (m.op === "icon")
          return {
            icon: { g: [], ports: [{ id: "D1", class: "Pin", side: "left", at: 50 }] },
            named: "rover",
            ...(installed ? { picture: PICTURE } : {}),
          };
        return reply(m);
      },
      "",
      (ws) => sockets.push(ws),
    );
    const board = page.locator('.react-flow__node[data-id="uno"]');
    await board.waitFor();
    await page.getByRole("tab", { name: "Library" }).click();
    const library = page.getByRole("navigation", { name: "Component library" });
    // boards are classes right in the library, so they are its cards, not rows of the tree
    const card = (name: string) => library.locator(`.library-card[data-f1-class="PaperboatHardware.${name}"]`);
    await library.getByRole("treeitem", { name: "PaperboatHardware" }).locator(".tree-name").click();
    await card("RoverUno").waitFor();
    assert.equal(await board.locator(".pb-pinout").count(), 0);
    assert.equal(await card("EspC3").count(), 0);

    installed = true;
    sockets[0]!.send(JSON.stringify({ op: "parts" }));
    await board.locator(".pb-pinout").waitFor({ timeout: 10_000 });
    await card("EspC3").waitFor({ timeout: 10_000 });
    // its card shows the board's picture, as the diagram does, inside the place for a part's icon
    const thumb = card("EspC3").locator(".thumb");
    await thumb.locator(".pb-pinout").waitFor();
    const [shown, place] = [await thumb.locator(".pb-pinout").boundingBox(), await thumb.boundingBox()];
    assert.ok(shown!.width > 20 && shown!.width <= place!.width && shown!.height <= place!.height, "fitted");

    // the search's drawing of it has the picture alone, which names its own pins
    await page.keyboard.press("ControlOrMeta+k");
    await page.keyboard.type("EspC3");
    const drawing = page.locator(".part-drawing");
    await drawing.locator(".pb-pinout").waitFor();
    assert.equal(await drawing.locator(".react-flow__handle, .part-port").count(), 0);
    await page.keyboard.press("Escape");
    await drawing.waitFor({ state: "detached" });

    await card("EspC3").dblclick();
    for (let i = 0; i < 100 && !asked.some((e) => e.startsWith("addComponent(")); i++) await page.waitForTimeout(100);
    assert.match(
      asked.find((e) => e.startsWith("addComponent(")) ?? "",
      /^addComponent\(rover, PaperboatHardware\.EspC3,/,
    );
  } finally {
    await browser.close();
  }
});
