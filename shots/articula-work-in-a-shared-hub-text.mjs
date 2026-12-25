// Takes articula-work-in-a-shared-hub-text: two guests of a shared hub, seen by the second.
// Shots cannot sign in two guests, so this one is a script. Share the hub first
// (paperboat share "<folder of Furuta Lab>"), then:
//   SHOTS_DIR=<folder of the Shots tool> CHROMIUM=<browser> node <this file> <share url> <code file> <out folder>
// and save the two PNGs, hub-light.png and hub-dark.png, as lossless WebP in docs/shots.
import { createRequire } from "node:module";
import { readFileSync } from "node:fs";
const { chromium } = createRequire(process.env.SHOTS_DIR + "/package.json")("playwright-core");
const [url, codeFile, out] = process.argv.slice(2);
const code = readFileSync(codeFile, "utf8").trim();
const b = await chromium.launch({ executablePath: process.env.CHROMIUM });
const wait = (s) => new Promise((ok) => setTimeout(ok, s * 1000));
async function guest(name, theme) {
  const c = await b.newContext({ viewport: { width: 1440, height: 700 }, deviceScaleFactor: 2, colorScheme: theme });
  const p = await c.newPage();
  p.setDefaultTimeout(30000);
  await p.goto(url);
  await p.getByLabel("Code").fill(code);
  await p.getByLabel("Your name").fill(name);
  await p.getByRole("button", { name: "Continue" }).click();
  await wait(6);
  await p.goto(url.replace(/\/?$/, "/") + "articula/");
  await wait(8);
  const files = p.locator('[data-help="articula.panel.files"]');
  await files
    .getByText("TwoTanks", { exact: true })
    .first()
    .waitFor({ state: "attached" })
    .catch(() => {});
  if (!(await files.getByText("TwoTanks", { exact: true }).isVisible())) {
    await files.getByText("Tanks", { exact: true }).filter({ visible: true }).first().click();
    await wait(3);
  }
  await files.getByText("TwoTanks", { exact: true }).dblclick();
  // the folder opens with a model of its own: its tab goes, so that the one model stands alone
  await p.locator(".editor-tab.on", { hasText: "TwoTanks" }).waitFor();
  await p.evaluate(() => {
    for (const x of document.querySelectorAll(".editor-tab:not(.on) button.remove")) x.click();
  });
  await wait(6);
  await p.locator('[aria-label="View"].seg').getByText("Text", { exact: true }).click();
  await wait(2);
  await p.setViewportSize({ width: 1260, height: 470 });
  await wait(3);
  const hide = p.locator('[aria-label="Hide Simulate"], [title="Hide Simulate"]').filter({ visible: true });
  if (await hide.count()) await hide.first().click();
  await wait(2);
  return { c, p };
}
for (const theme of ["light", "dark"]) {
  const ada = await guest("Ada", theme),
    tomas = await guest("Tomas", theme);
  // Ada selects the two values of the second tank, so that the caret and the selection are both to be seen
  await ada.p.locator(".cm-line", { hasText: "Tank T2" }).first().click();
  await ada.p.keyboard.press("Home");
  for (let i = 0; i < 15; i++) await ada.p.keyboard.press("ArrowRight");
  for (let i = 0; i < 8; i++) await ada.p.keyboard.press("Shift+ArrowRight");
  await ada.p.mouse.move(2, 460);
  await tomas.p.mouse.move(2, 460);
  await wait(2);
  const boxes = [];
  for (const q of [".editor-tabs-strip", '[aria-label="View"].seg', ".notch-peek"])
    boxes.push(await tomas.p.locator(q).first().boundingBox());
  const x = Math.min(...boxes.map((r) => r.x)) - 12,
    y = Math.min(...boxes.map((r) => r.y)) - 12;
  const clip = {
    x,
    y,
    width: Math.max(...boxes.map((r) => r.x + r.width)) + 12 - x,
    height: Math.max(...boxes.map((r) => r.y + r.height)) + 12 - y,
  };
  await tomas.p.screenshot({ path: `${out}/hub-${theme}.png`, clip });
  await ada.c.close();
  await tomas.c.close();
  await wait(3);
}
await b.close();
