// Takes articula-station-for-simplicial-flow. Shots cannot drag the divider of the Commander view, so
// this one is a script. Open Simplicial on a copy of shots/tank, then:
//   SHOTS_DIR=<folder of the Shots tool> CHROMIUM=<browser> node <this file> <app url> <that folder> <out folder>
// and save flow-light.png and flow-dark.png as lossless WebP in docs/shots.
import { createRequire } from "node:module";
const { chromium } = createRequire(process.env.SHOTS_DIR + "/package.json")("playwright-core");
const [url, folder, out] = process.argv.slice(2);
const b = await chromium.launch({
  executablePath: process.env.CHROMIUM,
  args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader"],
});
const wait = (s) => new Promise((ok) => setTimeout(ok, s * 1000));
async function drag(p, from, to) {
  await p.mouse.move(...from);
  await p.mouse.down();
  await p.mouse.move(...to, { steps: 12 });
  await p.mouse.up();
  await wait(1);
}
for (const theme of ["light", "dark"]) {
  const c = await b.newContext({ viewport: { width: 1200, height: 788 }, deviceScaleFactor: 2, colorScheme: theme });
  const p = await c.newPage();
  p.setDefaultTimeout(30000);
  const named = (n) => p.locator(`[aria-label="${n}"], [title="${n}"]`).filter({ visible: true }).first();
  await p.goto(`${url.replace(/\/?$/, "/")}?open=${folder}/tank-level.psf`);
  await wait(12);
  await p.getByText("Commander", { exact: true }).click();
  await wait(2);
  if (await named("Hide Variables").count()) await named("Hide Variables").click();
  if (await named("Show Board").count()) await named("Show Board").click();
  await wait(2);
  // a lower Board, so that the whole card of the tank has room above it
  const board = await p.locator('[data-help="simplicial.panel.board"]').boundingBox();
  await drag(p, [600, board.y - 7], [600, 550]);
  const card = p.locator(".react-flow").first().locator('.react-flow__node[data-id="tank-1"]');
  const flow = await p.locator('[data-help="simplicial.panel.flow"]').boundingBox();
  const at = await card.boundingBox();
  const pane = await p.locator(".react-flow").first().boundingBox();
  const dx = pane.x + pane.width / 2 - (at.x + at.width / 2),
    dy = pane.y + pane.height / 2 - (at.y + at.height / 2);
  await drag(p, [pane.x + 20, flow.y + 60], [pane.x + 20 + dx, flow.y + 60 + dy]);
  await p.keyboard.press("Control+r");
  await p.getByText("600.0", { exact: false }).first().waitFor();
  await wait(4);
  await p
    .locator(".react-flow", { has: p.locator('.react-flow__node[data-id="pid-1"]') })
    .locator("..")
    .getByRole("button", { name: "Fit to view" })
    .click();
  await wait(1);
  await p.evaluate(() => document.activeElement?.blur());
  await p.mouse.move(1199, 787);
  await wait(2);
  await p.screenshot({ path: `${out}/flow-${theme}.png`, clip: { x: 14, y: 56, width: 1148, height: 718 } });
  await c.close();
}
await b.close();
