import assert from "node:assert/strict";
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import { createRequire as requireFrom } from "node:module";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { freePort } from "./port.ts";
import type { Browser, Page } from "playwright-core";

const root = process.cwd(); // scripts/test.ts runs the bundle from the checkout
const { chromium } = requireFrom(path.join(root, "package.json"))(
  "playwright-core",
) as typeof import("playwright-core");
const chrome = [
  process.env.CHROME,
  "/usr/bin/google-chrome",
  "/usr/lib64/chromium-browser/chromium-browser",
  "/usr/lib/chromium/chromium",
  "/usr/bin/chromium",
].find((p) => p && fs.existsSync(p));
const serverBin = path.join(root, "server/build/articula-server");
// paperboatd and podman of a sandbox's own, never the user's: refused outside one (scripts/sandbox.sh -- npm test)
if (spawnSync(path.join(root, "scripts/sandbox.sh"), ["--check"], { stdio: "inherit" }).status !== 0)
  throw new Error("library.test.ts: not in a sandbox: npm test runs in one");
const omc = spawnSync("paperboat", ["runtime", "list"], { encoding: "utf8" }).stdout?.includes("omc@");
const skip =
  process.platform !== "linux"
    ? "Linux only"
    : !fs.existsSync(path.join(root, "dist/main.js"))
      ? "no dist/ (npm run build)"
      : !fs.existsSync(serverBin)
        ? "no server (npm run build:server)"
        : !omc
          ? "no omc (paperboat's omc runtime)"
          : !chrome && "no Chrome (set CHROME)";

const at = (x: number, y = 0) =>
  `annotation(Placement(transformation(origin = {${x}, ${y}}, extent = {{-10, -10}, {10, 10}})))`;
const MODEL = `model Pendulum
  Modelica.Mechanics.Rotational.Components.Inertia hub(J = 0.1) ${at(0)};
end Pendulum;
`;

test("a library card's menu: Open shows the class read-only, Extend… writes a model that extends it; a double-click says what it added (gap 08)", {
  skip,
  timeout: 600_000,
}, async () => {
  const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "articula-library-")));
  const work = path.join(tmp, "work");
  fs.mkdirSync(work);
  fs.writeFileSync(path.join(work, "Pendulum.mo"), MODEL);
  fs.writeFileSync(
    path.join(work, "Other.mo"),
    `model Other\n  Modelica.Electrical.Analog.Basic.Resistor R1(R = 5) ${at(0)};\nend Other;\n`,
  );
  const env = {
    ...process.env,
    XDG_CONFIG_HOME: path.join(tmp, "config"),
    ARTICULA_WORKSPACE: path.join(tmp, "articula"),
  };
  let server: ChildProcess | undefined, browser: Browser | undefined;
  const shot = async (page: Page, name: string) =>
    process.env.PB_SHOTS && page.screenshot({ path: path.join(process.env.PB_SHOTS, `articula-${name}.png`) });
  try {
    const port = await freePort();
    server = spawn(
      serverBin,
      [path.join(work, "Pendulum.mo"), "--port", String(port), "--app", path.join(root, "dist")],
      { env, stdio: ["ignore", "pipe", "inherit"] },
    );
    await new Promise<void>((ok, no) => {
      server!.stdout!.on("data", (d: Buffer) => d.toString().includes("articula/0") && ok());
      server!.once("exit", (code) => no(new Error(`the server stopped (${code})`)));
    });
    browser = await chromium.launch({ executablePath: chrome });
    const page = await (await browser.newContext({ viewport: { width: 1440, height: 900 } })).newPage();
    await page.goto(`http://127.0.0.1:${port}/`);
    await page.locator('.react-flow__node[data-id="hub"]').waitFor({ timeout: 180_000 });
    await page.getByRole("tab", { name: "Library" }).click();
    await page.getByLabel("Search components").fill("Joints.Revolute");
    const card = page
      .locator(".library-card")
      .filter({ has: page.locator('b.card-name:text-is("Revolute")') })
      .first();
    await card.waitFor({ timeout: 60_000 });

    // a double-click adds, and says so (it was silent)
    await card.dblclick();
    const toast = page.locator(".toast", { hasText: "R1 added to Pendulum" });
    await toast.waitFor({ timeout: 30_000 });
    // an edit after it (hub's J), then the toast's Remove: R1 goes, J stays (Undo would have taken back J)
    await page.locator('.react-flow__node[data-id="R1"]').waitFor();
    await page.locator('.react-flow__node[data-id="hub"]').click();
    const j = page.getByLabel("hub.J", { exact: true });
    await j.fill("0.5");
    await j.press("Enter");
    await page.keyboard.press("Escape");
    await page.waitForTimeout(1500);
    await toast.getByRole("button", { name: "Remove" }).click();
    await page.locator('.react-flow__node[data-id="R1"]').waitFor({ state: "detached", timeout: 30_000 });
    await page.waitForTimeout(1000);
    assert.equal(await page.locator('.react-flow__node[data-id="hub"]').count(), 1);
    await page.getByRole("radio", { name: "Text" }).click();
    await page.getByRole("radio", { name: "Diagram" }).click();
    await page.locator('.react-flow__node[data-id="hub"]').click();
    assert.equal(await page.getByLabel("hub.J", { exact: true }).inputValue(), "0.5", "J as it was set after the add");
    await page.keyboard.press("Escape");

    // the toast is the model's it was made in: another open, it goes (its Remove took Other's own R1 before)
    await page.getByRole("tab", { name: "Library" }).click();
    await card.dblclick();
    await toast.waitFor({ timeout: 30_000 });
    await page.getByRole("tab", { name: "Files" }).click();
    await page.getByRole("tree", { name: "Workspace" }).getByText("Other", { exact: true }).click();
    await page.locator('.react-flow__node[data-id="R1"]').waitFor({ timeout: 60_000 });
    await toast.waitFor({ state: "detached", timeout: 10_000 });
    assert.equal(await page.locator('.react-flow__node[data-id="R1"]').count(), 1, "Other's R1 stays");
    await page.getByRole("tree", { name: "Workspace" }).getByText("Pendulum", { exact: true }).click();
    await page.locator('.react-flow__node[data-id="hub"]').waitFor({ timeout: 60_000 });
    await page.getByRole("tab", { name: "Library" }).click();

    // right-click: the menu
    await card.click({ button: "right" });
    const menu = page.getByRole("menu", { name: "Revolute" });
    await menu.waitFor();
    assert.deepEqual(
      (await menu.getByRole("menuitem").allInnerTexts()).map((t) => t.replace(/\s+/g, " ").trim()),
      [
        "Add to Pendulum double-click",
        "Open (read-only)",
        "Duplicate into the workspace…",
        "Extend into a new model…",
        "Documentation",
        "Copy name",
      ],
    );
    await shot(page, "library-menu");

    // Open: a lock tab with the class's text from omc, read-only
    await menu.getByRole("menuitem", { name: "Open (read-only)" }).click();
    const view = page.getByRole("region", { name: "Revolute, read-only" });
    await view.waitFor({ timeout: 60_000 });
    assert.match(await view.innerText(), /model Revolute/);
    assert.equal(await page.getByRole("tab", { name: /Revolute/ }).getAttribute("aria-selected"), "true");
    await shot(page, "library-open");
    // its diagram too, read-only, from the model reader
    const banner = page.getByRole("note", { name: /Revolute: a library class/ });
    await banner.getByRole("radio", { name: "Diagram" }).click();
    await page.locator('.lib-canvas .react-flow__node[data-id="frame_a"]').waitFor({ timeout: 60_000 });
    assert.equal(await page.locator('.lib-canvas .react-flow__node[data-id="frame_b"]').count(), 1);
    await shot(page, "library-open-diagram");
    await banner.getByRole("radio", { name: "Text" }).click();

    // Duplicate…: its text as a class of the workspace, every relative name made full; it checks as the original does
    const omc = (expr: string) =>
      page.evaluate(
        ({ port, expr }) =>
          new Promise<string>((ok, no) => {
            const ws = new WebSocket(`ws://127.0.0.1:${port}`);
            ws.onopen = () => ws.send(JSON.stringify({ id: 1, op: "omc", expr }));
            ws.onmessage = (m) => {
              const r = JSON.parse(String(m.data));
              if (r.id === 1) {
                ws.close();
                if (r.ok) ok(r.result);
                else no(new Error(r.error));
              }
            };
          }),
        { port, expr },
      );
    await page
      .getByRole("note", { name: /Revolute: a library class/ })
      .getByRole("button", { name: "Duplicate…" })
      .click();
    const dup = page.getByRole("dialog", { name: "Duplicate Revolute" });
    await dup.waitFor();
    await dup.getByLabel("Name", { exact: true }).fill("RevoluteCopy");
    await dup
      .getByLabel("The class it writes")
      .filter({ hasText: /lines, its names made full/ })
      .waitFor({ timeout: 60_000 });
    await shot(page, "library-duplicate");
    await dup.getByRole("button", { name: "Duplicate", exact: true }).click();
    await dup.waitFor({ state: "detached", timeout: 60_000 });
    const copy = fs.readFileSync(path.join(work, "RevoluteCopy.mo"), "utf8");
    assert.match(copy, /^model RevoluteCopy "Revolute joint/);
    assert.match(copy, /end RevoluteCopy;\n$/);
    assert.match(copy, /Modelica\.Units\.SI\.Angle phi/, "SI, an import of MultiBody's, made full");
    assert.match(
      copy,
      /Modelica\.Mechanics\.MultiBody\.Frames\.Orientation R_rel/,
      "Frames, a sibling package, made full",
    );
    await page.getByRole("tab", { name: /RevoluteCopy/ }).waitFor({ timeout: 60_000 });
    const counts = (reply: string) => /has (\d+) equation\(s\) and (\d+) variable/.exec(reply)?.slice(1).join("/");
    const original = await omc("checkModel(Modelica.Mechanics.MultiBody.Joints.Revolute)");
    assert.match(await omc("checkModel(RevoluteCopy)"), /completed successfully/);
    assert.equal(counts(await omc("checkModel(RevoluteCopy)")), counts(original), "the copy checks as the original");

    // back to the class, then Extend…
    await page.getByRole("tab", { name: /^Revolute/ }).click();

    // Extend…: a model of the workspace that extends it, nothing else in it; it opens
    await page
      .getByRole("note", { name: /Revolute: a library class/ })
      .getByRole("button", { name: "Extend…" })
      .click();
    const dlg = page.getByRole("dialog", { name: "Extend Revolute" });
    await dlg.waitFor();
    await dlg
      .getByLabel("The class it writes")
      .filter({ hasText: "Revolute joint, extended" })
      .waitFor({ timeout: 30_000 }); // the class's own words, from omc
    assert.match(
      await dlg.getByLabel("The class it writes").innerText(),
      /model MyRevolute\n {2}"Revolute joint, extended"\n {2}extends Modelica\.Mechanics\.MultiBody\.Joints\.Revolute;\nend MyRevolute;/,
    );
    await shot(page, "library-extend");
    await dlg.getByRole("button", { name: "Extend", exact: true }).click();
    await dlg.waitFor({ state: "detached", timeout: 60_000 });
    assert.equal(
      fs.readFileSync(path.join(work, "MyRevolute.mo"), "utf8"),
      'model MyRevolute\n  "Revolute joint, extended"\n  extends Modelica.Mechanics.MultiBody.Joints.Revolute;\nend MyRevolute;\n',
    );
    await page.getByRole("tab", { name: /MyRevolute/ }).waitFor({ timeout: 60_000 });
    assert.equal(await page.getByRole("tab", { name: /MyRevolute/ }).getAttribute("aria-selected"), "true", "it opens");
  } finally {
    await browser?.close();
    server?.kill();
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
