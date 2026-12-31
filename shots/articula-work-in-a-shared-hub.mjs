// Takes articula-work-in-a-shared-hub-diagram and -text: two guests of a shared hub, both seen by the second.
// Shots cannot sign in two guests, so this one is a script. Share the hub first, and anew for every run, so that
// nobody of an earlier run is still listed (paperboat share "<folder of Furuta Lab>" --run-code, which only this computer reaches), then:
//   SHOTS_DIR=<folder of the Shots tool> CHROMIUM=<browser> node <this file> <share url> <code file> <out folder>
// and copy the four .webp files of the out folder to docs/shots.
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";

const { chromium } = createRequire(`${process.env.SHOTS_DIR}/package.json`)("playwright-core");
const [url, codeFile, out] = process.argv.slice(2);
const code = readFileSync(codeFile, "utf8").trim();
const b = await chromium.launch({ executablePath: process.env.CHROMIUM });
const wait = (s) => new Promise((ok) => setTimeout(ok, s * 1000));
const view = (p, name) => p.locator('[aria-label="View"].seg').getByText(name, { exact: true }).click();

async function guest(name) {
  const c = await b.newContext({ viewport: { width: 1260, height: 640 }, deviceScaleFactor: 2, colorScheme: "light" });
  const p = await c.newPage();
  p.setDefaultTimeout(30000);
  await p.goto(url);
  await p.getByLabel("Code").fill(code);
  await p.getByLabel("Your name").fill(name);
  await p.getByRole("button", { name: "Continue" }).click();
  await wait(6);
  await p.goto(`${url.replace(/\/?$/, "/")}articula/`);
  await wait(8);
  const files = p.locator('[data-help="articula.panel.files"]');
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
  await wait(4);
  await view(p, "Diagram");
  await wait(3);
  const hide = p.locator('[aria-label="Hide Simulate"], [title="Hide Simulate"]').filter({ visible: true });
  if (await hide.count()) await hide.first().click();
  await wait(2);
  await p.getByLabel("Fit to view").filter({ visible: true }).first().click();
  await wait(2);
  return { c, p };
}

/** The picture `name` in both themes from the second guest's window, with number labels at `marks`. */
async function take(p, name, clip, marks, before) {
  for (const theme of ["light", "dark"]) {
    await p.emulateMedia({ colorScheme: theme });
    await wait(3);
    await before?.();
    await p.screenshot({ path: `${out}/${name}-${theme}.raw.png`, ...(clip && { clip }) });
  }
  const { width, height } = clip ?? p.viewportSize();
  // with [open], `shots render` draws the marks it finds beside each raw picture, at twice the size
  const size = [Math.round(width), Math.round(height)];
  const drawn = marks.map(([x, y], i) => ({ kind: "number", n: String(i + 1), at: [Math.round(x), Math.round(y)] }));
  for (const theme of ["light", "dark"])
    writeFileSync(`${out}/${name}-${theme}.marks.json`, JSON.stringify({ marks: drawn }));
  writeFileSync(
    `${out}/${name}.scene.toml`,
    `version = 1\napp = "articula"\nname = "${name}"\nsize = [${size}]\n[open]\nlaunch = "articula"\n`,
  );
  execFileSync("node", [`${process.env.SHOTS_DIR}/bin/shots.ts`, "render", `${out}/${name}.scene.toml`], {
    stdio: "inherit",
  });
}

const mei = await guest("Mei"),
  tomas = await guest("Tomas");

// the diagram: Mei picks the second tank and holds the pointer beside it
const box = (p, q) => p.locator(q).filter({ visible: true }).first().boundingBox();
await mei.p.mouse.click(1062, 224);
await wait(2);
await mei.p.mouse.move(975, 385, { steps: 8 });
await tomas.p.mouse.move(2, 638);
await wait(3);
const bar = await box(tomas.p, '.pb-person[title^="Mei"]:not(.small)'),
  file = await box(tomas.p, '.file-people .pb-person[title^="Mei"]'),
  pointer = await box(tomas.p, ".pb-peer-pointer > span"),
  picked = await box(tomas.p, ".pb-peer-selection");
await take(tomas.p, "articula-work-in-a-shared-hub-diagram", null, [
  [bar.x - 18, bar.y + bar.height / 2],
  [file.x - 18, file.y + file.height / 2],
  [pointer.x - 30, pointer.y + pointer.height / 2],
  [picked.x - 20, picked.y + 16],
]);

// the text: Mei selects the two values of the second tank, so that the caret and the selection are both to be seen
for (const { p } of [mei, tomas]) {
  await view(p, "Text");
  await wait(2);
  await p.setViewportSize({ width: 1260, height: 470 });
  await wait(3);
}
await mei.p.locator(".cm-line", { hasText: "Tank T2" }).first().click();
await mei.p.keyboard.press("Home");
for (let i = 0; i < 8; i++) await mei.p.keyboard.press("ArrowRight");
for (let i = 0; i < 15; i++) await mei.p.keyboard.press("Shift+ArrowRight");
await mei.p.mouse.move(2, 460);
const boxes = [];
for (const q of [".editor-tabs-strip", '[aria-label="View"].seg', ".notch-peek"]) boxes.push(await box(tomas.p, q));
const x = Math.min(...boxes.map((r) => r.x)) - 12,
  y = Math.min(...boxes.map((r) => r.y)) - 12;
await take(
  tomas.p,
  "articula-work-in-a-shared-hub-text",
  {
    x,
    y,
    width: Math.max(...boxes.map((r) => r.x + r.width)) + 12 - x,
    height: Math.max(...boxes.map((r) => r.y + r.height)) + 12 - y,
  },
  [],
  // the name shows while Tomas points at the caret
  async () => {
    const caret = await box(tomas.p, ".pb-text-peer-caret");
    await tomas.p.mouse.move(caret.x - 3, caret.y + caret.height / 2);
    await tomas.p.mouse.move(caret.x + 1, caret.y + caret.height / 2);
    await wait(0.5);
  },
);
await mei.c.close();
await tomas.c.close();
await b.close();
