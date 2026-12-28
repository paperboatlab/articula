// In a browser: one diagram in two windows of a shared hub. Each sees the other's pointer with their name, and what they
// picked, a part, a text or a wire, where it stands in their own view; nobody sees their own, and one who turns to the
// text or leaves isn't on the diagram any more. Needs a Chrome or Chromium (set CHROME); skipped without.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { buildPage, launch, shot, skipPage } from "./browser.ts";

test("each sees on the diagram where the other is and what they picked", {
  skip: skipPage,
  timeout: 120_000,
}, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "articula-dpeers-"));
  const browser = await launch();
  try {
    const page = await browser.newPage({ viewport: { width: 720, height: 900 } });
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await page.goto(await buildPage("diagramPeers", dir));
    const inMira = (what: string) => page.locator(`#mira ${what}`),
      inJonas = (what: string) => page.locator(`#jonas ${what}`);
    const middle = async (at: ReturnType<typeof inMira>) => {
      const b = (await at.boundingBox())!;
      return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
    };
    const near = (a: { x: number; y: number }, b: { x: number; y: number }, what: string) =>
      assert.ok(Math.hypot(a.x - b.x, a.y - b.y) < 8, `${what}: ${JSON.stringify([a, b])}`);
    await inMira('.react-flow__node[data-id="R2"]').waitFor();
    await page.waitForTimeout(400); // each view is fitted to the model once
    // Mira looks from further away: the marks follow what is drawn, not the window
    await inMira(".react-flow__pane").hover({ position: { x: 60, y: 60 } });
    await page.mouse.wheel(0, 240);
    await page.mouse.move(0, 899);
    await page.waitForTimeout(300);

    await inJonas('.react-flow__node[data-id="R2"]').hover();
    const pointer = inMira(".pb-peer-pointer");
    await pointer.waitFor();
    assert.equal(await pointer.innerText(), "Jonas");
    assert.equal(await inJonas(".pb-peer").count(), 0, "nobody sees their own");
    await page.waitForTimeout(200); // it glides there
    const dot = (await pointer.boundingBox())!;
    near(dot, await middle(inMira('.react-flow__node[data-id="R2"]')), "Jonas's pointer");
    const onTop = await pointer.evaluate((e: HTMLElement) => {
      const { x, y } = e.getBoundingClientRect();
      e.style.pointerEvents = "auto"; // or it isn't found
      const top = document.elementFromPoint(x + 1, y + 1);
      e.style.pointerEvents = "";
      return top === e;
    });
    assert.ok(onTop, "the pointer is over the part, not under it");

    await inJonas('.react-flow__node[data-id="R1"]').click();
    const outline = inMira('.pb-peer-selection[data-block="R1"]');
    await outline.waitFor();
    near(await middle(outline), await middle(inMira('.react-flow__node[data-id="R1"]')), "the picked part");
    assert.equal(await inMira(".react-flow__node.selected").count(), 0, "Mira's own choice is hers");
    await shot(page, "diagram-peers");

    // a text of the diagram, which lies under the parts, is outlined as a part is
    const note = await middle(inJonas(".react-flow__node-drawing"));
    await page.mouse.click(note.x, note.y);
    const noted = inMira('.pb-peer-selection[data-block="drawing:0"]');
    await noted.waitFor();
    near(await middle(noted), await middle(inMira(".react-flow__node-drawing")), "the picked text");
    await outline.waitFor({ state: "detached" });

    await inJonas(".react-flow__edge").first().click({ force: true });
    await inMira(".pb-peer-wire path").waitFor({ state: "attached" });
    await noted.waitFor({ state: "detached" });

    // in the text he is there, and not here; and back again
    await page.evaluate(() => window.showDiagram("jonas", false));
    await inMira(".pb-peer").waitFor({ state: "detached" });
    await page.evaluate(() => window.showDiagram("jonas", true));
    await inMira(".pb-peer").waitFor({ state: "attached" });
    await page.evaluate(() => window.leaves());
    await inMira(".pb-peer").waitFor({ state: "detached" });
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
