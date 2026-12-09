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
  throw new Error("dialog.test.ts: not in a sandbox: npm test runs in one");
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

/** The Pendulum open in the page, on the real server and omc; `omc(expr)` asks the same session as the page. */
async function withPendulum(
  fn: (page: Page, omc: (expr: string) => Promise<string>, shot: (name: string) => Promise<unknown>) => Promise<void>,
) {
  const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "articula-dialog-")));
  const work = path.join(tmp, "work");
  fs.mkdirSync(work);
  fs.writeFileSync(path.join(work, "Pendulum.mo"), MODEL);
  const env = {
    ...process.env,
    XDG_CONFIG_HOME: path.join(tmp, "config"),
    ARTICULA_WORKSPACE: path.join(tmp, "articula"),
  };
  let server: ChildProcess | undefined, browser: Browser | undefined;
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
    await page.locator('.react-flow__node[data-id="pivot"]').waitFor({ timeout: 180_000 });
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
    await fn(page, omc, (name) =>
      process.env.PB_SHOTS
        ? page.screenshot({ path: path.join(process.env.PB_SHOTS, `articula-${name}.png`) })
        : Promise.resolve(),
    );
  } finally {
    await browser?.close();
    server?.kill();
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

test(
  "the component dialog: a double-click opens the class's tabs and groups; enable greys; OK writes, Esc doesn't (gap 01)",
  { skip, timeout: 600_000 },
  () =>
    withPendulum(async (page, _omc, shot) => {
      const node = (n: string) => page.locator(`.react-flow__node[data-id="${n}"]`);
      // a click still opens the popover; a double-click the dialog, in its place
      await node("hub").click();
      await page.locator(".studio-popover").waitFor();
      await node("pivot").dblclick();
      const dlg = page.getByRole("dialog", { name: "pivot" });
      await dlg.waitFor();
      assert.equal(await page.locator(".studio-popover").count(), 0);
      await dlg.getByRole("tab", { name: /^Advanced/ }).waitFor({ timeout: 60_000 });
      assert.deepEqual(
        (await dlg.getByRole("tab").allInnerTexts()).map((t) => t.replace(/\d+$/, "").trim()),
        ["General", "Animation", "Advanced"],
      );
      const row = (n: string) => dlg.locator(".set-row").filter({ has: page.locator(`b:text-is("${n}")`) });
      assert.match(await row("useAxisFlange").innerText(), /set here/);
      assert.match(await row("n").innerText(), /Axis of rotation/, "each row says what it is");
      await shot("dialog-general");
      // an enumeration is the kit Select, the class's value first
      await dlg.getByRole("tab", { name: /^Advanced/ }).click();
      assert.equal(await dlg.getByRole("button", { name: "stateSelect" }).innerText(), "StateSelect.prefer · default");

      // Animation: the class's values greyed; set one; untick animation on General and the group greys
      await dlg.getByRole("tab", { name: /^Animation/ }).click();
      const length = dlg.getByLabel("cylinderLength", { exact: true });
      assert.equal(await length.getAttribute("placeholder"), "world.defaultJointLength");
      assert.match(await row("cylinderLength").innerText(), /from world/);
      assert.equal(
        await dlg.locator(".cd-swatch").evaluate((e) => getComputedStyle(e).backgroundColor),
        "rgb(255, 0, 0)",
        "Types.Defaults.JointColor",
      );
      await length.fill("0.2");
      await shot("dialog-animation");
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
      await page.waitForFunction(
        () => (document.querySelector('[aria-label="cylinderLength"]') as HTMLInputElement | null)?.value === "0.2",
        null,
        { timeout: 60_000 },
      );
      assert.match(await row("cylinderLength").innerText(), /set here/);
      // × goes back to the class's: the modifier is removed
      await dlg.getByRole("button", { name: "Reset cylinderLength" }).click();
      await dlg.getByRole("button", { name: "OK" }).click();
      await dlg.waitFor({ state: "detached" });
      assert.equal(await page.locator(".canvas .notice").count(), 0, "omc took it");
      await node("pivot").dblclick();
      await dlg.getByRole("tab", { name: /^Animation/ }).click();
      await page.waitForFunction(
        () => (document.querySelector('[aria-label="cylinderLength"]') as HTMLInputElement | null)?.value === "",
        null,
        { timeout: 60_000 },
      );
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
    }),
);

test(
  "the component dialog: start and fixed by OMEdit's rule: Body a tab, Inertia a group, Revolute none (gap 02)",
  { skip, timeout: 600_000 },
  () =>
    withPendulum(async (page, omc, shot) => {
      const node = (n: string) => page.locator(`.react-flow__node[data-id="${n}"]`);
      // Body: an Initialization tab; r_0 an array, so fixed is written `each fixed`
      await node("pendulum").dblclick();
      const body = page.getByRole("dialog", { name: "pendulum" });
      await body.getByRole("tab", { name: /^Initialization/ }).click({ timeout: 60_000 });
      const start = body.getByLabel("r_0 start", { exact: true });
      assert.equal(await start.getAttribute("placeholder"), "{0, 0, 0} · Body's");
      await start.fill("{0, 0.1, 0}");
      await body.getByLabel("r_0 fixed", { exact: true }).check();
      assert.match(
        await body.getByLabel("The declaration after OK").innerText(),
        /r_0\(start = \{0, 0\.1, 0\}, each fixed = true\)/,
      );
      await shot("dialog-initialization");
      await body.getByRole("button", { name: "OK" }).click();
      await body.waitFor({ state: "detached" });
      assert.match(await omc("list(Pendulum)"), /r_0\(start = \{0, 0\.1, 0\}, each fixed = true\)/);
      assert.match(await omc("checkModel(Pendulum)"), /completed successfully/);
      // undo takes both away; redo writes them back as they were: `each fixed`, not a fixed omc refuses for an array
      const r0 = async () => /r_0\([^)]*\)/.exec(await omc("list(Pendulum)"))?.[0] ?? "";
      const until = async (want: string) => {
        for (let i = 0; i < 40 && (await r0()) !== want; i++) await page.waitForTimeout(250);
        assert.equal(await r0(), want);
        await page.waitForTimeout(1000); // an undo step is the canvas once it settles (300 ms)
      };
      await page.waitForTimeout(1000);
      await page.locator(".canvas").focus();
      await page.keyboard.press("Control+z");
      await until("");
      await page.keyboard.press("Control+Shift+z");
      await until("r_0(start = {0, 0.1, 0}, each fixed = true)");
      assert.match(await omc("checkModel(Pendulum)"), /completed successfully/);

      // Inertia: an Initialization group on General, Modelica's 0 and fixed = false greyed
      await node("hub").dblclick();
      const hub = page.getByRole("dialog", { name: "hub" });
      const section = hub.locator(".settings-section").filter({ has: page.locator('h3:text-is("Initialization")') });
      await section.waitFor({ timeout: 60_000 });
      assert.deepEqual(await section.locator(".sl b").allInnerTexts(), ["phi", "w", "a"]);
      assert.equal(await hub.getByLabel("phi start", { exact: true }).getAttribute("placeholder"), "0 · Modelica's");
      await shot("dialog-inertia");
      await page.keyboard.press("Escape");
      await hub.waitFor({ state: "detached" });

      // Revolute: none of phi, w, a is showStartAttribute: no Initialization, and what the text sets stays
      await node("pivot").dblclick();
      const pivot = page.getByRole("dialog", { name: "pivot" });
      await pivot.getByRole("tab", { name: /^Advanced/ }).waitFor({ timeout: 60_000 });
      assert.equal(await pivot.getByRole("tab", { name: /^Initialization/ }).count(), 0);
      assert.match(
        await pivot.locator(".cd-inline").innerText(),
        /No Initialization tab, as in OMEdit: Revolute doesn't mark phi showStartAttribute/,
      );
      assert.match(
        await pivot.getByLabel("The declaration after OK").innerText(),
        /phi\(fixed = true, start = alpha0\)/,
      );
    }),
);

test(
  "the component dialog's Modifiers field: merged into the part's modifier; an unknown name or an open bracket writes nothing (gap 07)",
  { skip, timeout: 600_000 },
  () =>
    withPendulum(async (page, omc, shot) => {
      await page.locator('.react-flow__node[data-id="pivot"]').dblclick();
      const dlg = page.getByRole("dialog", { name: "pivot" });
      await dlg.getByRole("tab", { name: /^Advanced/ }).waitFor({ timeout: 60_000 });
      // what no tab shows: kept as written, and offered under the field
      assert.match(
        await dlg.locator(".cd-livecap").first().innerText(),
        /On no tab, kept as written: phi\(fixed = true, start = alpha0\)/,
      );
      const field = dlg.getByLabel("Modifiers", { exact: true });
      await field.focus();
      await dlg.getByRole("button", { name: "phi(…)" }).click();
      assert.equal(await field.inputValue(), "phi()");
      assert.match(await dlg.getByRole("alert").innerText(), /phi\(…\) is empty/);
      // an unknown name: omc's words, OK off
      await field.fill("phi(nominal = 0.1), foo = 1");
      assert.match(
        await dlg.getByRole("alert").innerText(),
        /Modified element foo not found in class Revolute\. Nothing is written\./,
      );
      assert.equal(await dlg.getByRole("button", { name: "OK" }).isDisabled(), true);
      await field.fill("phi(nominal = 0.1");
      assert.match(await dlg.getByRole("alert").innerText(), /unbalanced brackets/);
      // a dotted name, checked through omc's own instance of the frame (#150): an unknown element or attribute writes nothing
      await field.fill("frame_a.foo = 1");
      assert.match(await dlg.getByRole("alert").innerText(), /Modified element foo not found in class frame_a\./);
      await field.fill("frame_a.r_0(nominall = 1)");
      assert.match(await dlg.getByRole("alert").innerText(), /nominall is not an attribute of frame_a\.r_0/);
      await field.fill("phi.nominall = 1");
      assert.match(await dlg.getByRole("alert").innerText(), /nominall is not an attribute of phi/);
      await field.fill("frame_a.r_0(nominal = 1)");
      assert.equal(await dlg.getByRole("alert").count(), 0);
      // a good one merges live, into the phi(…) the text has
      await field.fill("phi(nominal = 0.1)");
      assert.equal(await dlg.getByRole("alert").count(), 0);
      assert.match(
        await dlg.getByLabel("The declaration after OK").innerText(),
        /phi\(fixed = true, start = alpha0, nominal = 0\.1\)/,
      );
      await shot("dialog-modifiers");
      await dlg.getByRole("button", { name: "OK" }).click();
      await dlg.waitFor({ state: "detached" });
      assert.match(await omc("list(Pendulum)"), /phi\(fixed = true, start = alpha0, nominal = 0\.1\)/);
    }),
);
