// In a browser: the server says that the installed boards' parts are other ones (a toolkit installed, updated or removed
// while the window is open). The part on the diagram is drawn again, and the Library's open rows list what there is by
// now. The built page (npm run build) against tank.ts's stand-in. Needs a Chrome or Chromium; skipped without it or dist/.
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
      type: { name: "PaperboatBoards.rover.uno", restriction: "model" },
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
    const sockets: WebSocketRoute[] = []; // the page's own, and those it asks aside on
    await openTank(
      page,
      dist,
      (m) => {
        const expr = m.expr ?? "";
        const pkg = (m as { package?: string }).package;
        if (expr === "getModelInstance(Tank)") return JSON.stringify(JSON.stringify(INSTANCE));
        if (expr === "getClassNames()") return "{PaperboatBoards}";
        if (expr === "getClassNames(PaperboatBoards)") return installed ? "{esp, rover}" : "{rover}";
        if (/^getClassRestriction\(PaperboatBoards(\.\w+)?\)$/.test(expr)) return '"package"';
        if (m.op === "parts" && pkg === "PaperboatBoards")
          return { names: ["PaperboatBoards.rover.uno", ...(installed ? ["PaperboatBoards.esp.c3"] : [])] };
        if (m.op === "icon") return { icon: { g: [], ports: [] }, ...(installed ? { picture: PICTURE } : {}) };
        return reply(m);
      },
      "",
      (ws) => sockets.push(ws),
    );
    const board = page.locator('.react-flow__node[data-id="uno"]');
    await board.waitFor();
    await page.getByRole("tab", { name: "Library" }).click();
    const library = page.getByRole("navigation", { name: "Component library" });
    const row = (name: string) => library.getByRole("treeitem", { name, exact: false }).filter({ hasText: name });
    await row("PaperboatBoards").locator(".tree-name").dblclick();
    await row("rover").waitFor();
    assert.equal(await board.locator(".pb-pinout").count(), 0);
    assert.equal(await row("esp").count(), 0);

    installed = true;
    sockets[0]!.send(JSON.stringify({ op: "parts" }));
    await board.locator(".pb-pinout").waitFor({ timeout: 10_000 });
    await row("esp").waitFor({ timeout: 10_000 });
  } finally {
    await browser.close();
  }
});
