import assert from "node:assert/strict";
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import { createRequire as requireFrom } from "node:module";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import type { Browser, Page } from "playwright-core";

const root = process.cwd();   // scripts/test.ts runs the bundle from the checkout
const { chromium } = requireFrom(path.join(root, "package.json"))("playwright-core") as typeof import("playwright-core");
const chrome = [process.env.CHROME, "/usr/bin/google-chrome", "/usr/lib64/chromium-browser/chromium-browser", "/usr/lib/chromium/chromium", "/usr/bin/chromium"].find((p) => p && fs.existsSync(p));
const serverBin = path.join(root, "server/build/articula-server");
// paperboatd and podman of a sandbox's own, never the user's: refused outside one (scripts/sandbox.sh -- npm test)
if (spawnSync(path.join(root, "scripts/sandbox.sh"), ["--check"], { stdio: "inherit" }).status !== 0) throw new Error("dialog.test.ts: not in a sandbox: npm test runs in one");
const omc = spawnSync("paperboat", ["runtime", "list"], { encoding: "utf8" }).stdout?.includes("omc@");
const skip = process.platform !== "linux" ? "Linux only"
  : !fs.existsSync(path.join(root, "dist/main.js")) ? "no dist/ (npm run build)"
  : !fs.existsSync(serverBin) ? "no server (npm run build:server)"
  : !omc ? "no omc (paperboat's omc runtime)"
  : !chrome && "no Chrome (set CHROME)";

const at = (x: number, y = 0) => `annotation(Placement(transformation(origin = {${x}, ${y}}, extent = {{-10, -10}, {10, 10}})))`;
const MODEL = `model Pendulum
  parameter Real alpha0 = 0.035;
  inner Modelica.Mechanics.MultiBody.World world ${at(-80)};
  Modelica.Mechanics.MultiBody.Joints.Revolute pivot(n = {-1, 0, 0}, useAxisFlange = true, phi(fixed = true, start = alpha0)) "Pendulum pivot, along the arm" ${at(-40)};
  Modelica.Mechanics.MultiBody.Parts.Body pendulum(m = 0.03, r_CM = {0, 0.075, 0}) ${at(0)};
  Modelica.Mechanics.Rotational.Components.Inertia hub(J = 3.7e-4) ${at(-40, -40)};
equation
  connect(world.frame_b, pivot.frame_a);
  connect(pivot.frame_b, pendulum.frame_a);
  connect(pivot.axis, hub.flange_a);
end Pendulum;
`;

test("the component dialog: a double-click opens the class's tabs and groups; enable greys; OK writes, Esc doesn't (gap 01)", { skip, timeout: 600_000 }, async () => {
  const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "articula-dialog-")));
  const work = path.join(tmp, "work");
  fs.mkdirSync(work);
  fs.writeFileSync(path.join(work, "Pendulum.mo"), MODEL);
  const env = { ...process.env, XDG_CONFIG_HOME: path.join(tmp, "config"), ARTICULA_WORKSPACE: path.join(tmp, "articula") };
  let server: ChildProcess | undefined, browser: Browser | undefined;
  const shot = async (page: Page, name: string) => process.env.PB_SHOTS && page.screenshot({ path: path.join(process.env.PB_SHOTS, `articula-${name}.png`) });
  try {
    const port = 30700 + Math.floor(Math.random() * 90);
    server = spawn(serverBin, [path.join(work, "Pendulum.mo"), "--port", String(port), "--app", path.join(root, "dist")], { env, stdio: ["ignore", "pipe", "inherit"] });
    await new Promise<void>((ok, no) => {
      server!.stdout!.on("data", (d: Buffer) => d.toString().includes("articula/0") && ok());
      server!.once("exit", (code) => no(new Error(`the server stopped (${code})`)));
    });
    browser = await chromium.launch({ executablePath: chrome });
    const page = await (await browser.newContext({ viewport: { width: 1440, height: 900 } })).newPage();
    await page.goto(`http://127.0.0.1:${port}/`);
    const node = (n: string) => page.locator(`.react-flow__node[data-id="${n}"]`);
    await node("pivot").waitFor({ timeout: 180_000 });

    // a click still opens the popover; a double-click the dialog, in its place
    await node("hub").click();
    await page.locator(".studio-popover").waitFor();
    await node("pivot").dblclick();
    const dlg = page.getByRole("dialog", { name: "pivot" });
    await dlg.waitFor();
    assert.equal(await page.locator(".studio-popover").count(), 0);
    await dlg.getByRole("tab", { name: /^Advanced/ }).waitFor({ timeout: 60_000 });
    assert.deepEqual((await dlg.getByRole("tab").allInnerTexts()).map((t) => t.replace(/\d+$/, "").trim()), ["General", "Animation", "Advanced"]);
    const row = (n: string) => dlg.locator(".set-row").filter({ has: page.locator(`b:text-is("${n}")`) });
    assert.match(await row("useAxisFlange").innerText(), /set here/);
    assert.match(await row("n").innerText(), /Axis of rotation/, "each row says what it is");
    await shot(page, "dialog-general");
    // an enumeration is the kit Select, the class's value first
    await dlg.getByRole("tab", { name: /^Advanced/ }).click();
    assert.equal(await dlg.getByRole("button", { name: "stateSelect" }).innerText(), "StateSelect.prefer · default");

    // Animation: the class's values greyed; set one; untick animation on General and the group greys
    await dlg.getByRole("tab", { name: /^Animation/ }).click();
    const length = dlg.getByLabel("cylinderLength", { exact: true });
    assert.equal(await length.getAttribute("placeholder"), "world.defaultJointLength");
    assert.match(await row("cylinderLength").innerText(), /from world/);
    assert.equal(await dlg.locator(".cd-swatch").evaluate((e) => getComputedStyle(e).backgroundColor), "rgb(255, 0, 0)", "Types.Defaults.JointColor");
    await length.fill("0.2");
    await shot(page, "dialog-animation");
    await dlg.getByRole("tab", { name: /^General/ }).click();
    await dlg.getByLabel("animation", { exact: true }).uncheck();
    await dlg.getByRole("tab", { name: /^Animation/ }).click();
    assert.equal(await length.isDisabled(), true, "enable = animation: off");
    assert.match(await dlg.locator("h3").first().innerText(), /enable = animation \(off\)/);
    await dlg.getByRole("tab", { name: /^General/ }).click();
    await dlg.getByLabel("animation", { exact: true }).check();
    const live = await dlg.getByLabel("The declaration after OK").innerText();
    assert.match(live, /cylinderLength = 0\.2/);
    assert.match(live, /phi\(fixed = true, start = alpha0\)/);
    assert.match(await dlg.locator(".cd-count").innerText(), /^2 changes/);
    await dlg.getByRole("button", { name: "OK" }).click();
    await dlg.waitFor({ state: "detached" });

    // written: the dialog opens on it again, set here
    await node("pivot").dblclick();
    await dlg.getByRole("tab", { name: /^Animation/ }).click();
    await page.waitForFunction(() => (document.querySelector('[aria-label="cylinderLength"]') as HTMLInputElement | null)?.value === "0.2", null, { timeout: 60_000 });
    assert.match(await row("cylinderLength").innerText(), /set here/);
    // × goes back to the class's: the modifier is removed
    await dlg.getByRole("button", { name: "Reset cylinderLength" }).click();
    await dlg.getByRole("button", { name: "OK" }).click();
    await dlg.waitFor({ state: "detached" });
    assert.equal(await page.locator(".canvas .notice").count(), 0, "omc took it");
    await node("pivot").dblclick();
    await dlg.getByRole("tab", { name: /^Animation/ }).click();
    await page.waitForFunction(() => (document.querySelector('[aria-label="cylinderLength"]') as HTMLInputElement | null)?.value === "", null, { timeout: 60_000 });
    assert.match(await row("cylinderLength").innerText(), /from world/);
    await page.keyboard.press("Escape");
    await dlg.waitFor({ state: "detached" });

    // Esc writes nothing
    await node("hub").dblclick();
    const hub = page.getByRole("dialog", { name: "hub" });
    const j = hub.getByLabel("J", { exact: true });
    await j.waitFor({ timeout: 60_000 });
    assert.equal(await j.inputValue(), "3.7e-4");
    await j.fill("1");
    await page.keyboard.press("Escape");
    await hub.waitFor({ state: "detached" });
    await node("hub").dblclick();
    assert.equal(await hub.getByLabel("J", { exact: true }).inputValue(), "3.7e-4");
  } finally {
    await browser?.close();
    server?.kill();
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
