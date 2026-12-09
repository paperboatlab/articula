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
  throw new Error("diagram.test.ts: not in a sandbox: npm test runs in one");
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
const MIXER = `model Mixer "Arrays, a conditional part and a note"
  parameter Boolean useGround = true "Ground the chain";
  parameter Real g = 2;
  Modelica.Blocks.Sources.Sine sine ${at(-80, 20)};
  Modelica.Blocks.Sources.Step step(startTime = 0.5) ${at(-80, -20)};
  Modelica.Blocks.Math.MultiSum sum(nu = 2) ${at(-40)};
  Modelica.Blocks.Sources.Constant const ${at(-80, -60)};
  parameter Integer nIn = 2;
  Modelica.Blocks.Math.MultiSum sum2(nu = nIn) ${at(-40, -60)};
  Modelica.Electrical.Analog.Sources.SignalCurrent source ${at(0)};
  parameter Real R0 = 10;
  Modelica.Electrical.Analog.Basic.Resistor R[3](R = {10, 2*R0, 22}) ${at(40)};
  Modelica.Electrical.Analog.Basic.Ground ground if useGround ${at(0, -40)};
equation
  connect(sine.y, sum.u[1]);
  connect(step.y, sum.u[2]);
  connect(sine.y, sum2.u[1]);
  connect(step.y, sum2.u[2]);
  connect(sum.y, source.i);
  connect(source.n, R[1].p);
  connect(R[1].n, R[2].p);
  connect(R[2].n, R[3].p);
  connect(R[3].n, source.p);
  connect(source.p, ground.p);
  annotation(Diagram(graphics = {Text(extent = {{-100, 60}, {100, 40}}, textString = "Mixer: two signals drive a resistor chain"), Rectangle(extent = {{-96, 34}, {-56, -34}}, lineColor = {0, 0, 255}, pattern = LinePattern.Dash), Text(extent = {{-100, -60}, {100, -80}}, textString = "gain " + String(g))}));
end Mixer;
`;

test("the diagram draws an array as a stack and a conditional with its condition; no false unconnected (gap 05)", {
  skip,
  timeout: 600_000,
}, async () => {
  const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "articula-diagram-")));
  const work = path.join(tmp, "work");
  fs.mkdirSync(work);
  fs.writeFileSync(path.join(work, "Mixer.mo"), MIXER);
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
    server = spawn(serverBin, [path.join(work, "Mixer.mo"), "--port", String(port), "--app", path.join(root, "dist")], {
      env,
      stdio: ["ignore", "pipe", "inherit"],
    });
    await new Promise<void>((ok, no) => {
      server!.stdout!.on("data", (d: Buffer) => d.toString().includes("articula/0") && ok());
      server!.once("exit", (code) => no(new Error(`the server stopped (${code})`)));
    });
    browser = await chromium.launch({ executablePath: chrome });
    const page = await (await browser.newContext({ viewport: { width: 1440, height: 900 } })).newPage();
    await page.goto(`http://127.0.0.1:${port}/`);
    const node = (n: string) => page.locator(`.react-flow__node[data-id="${n}"]`);
    await node("R").waitFor({ timeout: 180_000 });

    // R[1].p … R[3].n wire the array's ports: balanced, no "R.p unconnected" and its false Fix
    await page.waitForFunction(
      () => /^(balanced|\d+ \/ \d+)$/.test(document.querySelector(".notch-peek")?.textContent ?? ""),
      null,
      { timeout: 120_000 },
    );
    assert.equal(await page.locator(".run-errors").count(), 0);
    // the array: a stack and its size; its wires reach the plate (the chain inside it isn't drawn)
    assert.match((await node("R").getAttribute("class"))!, /part-array/);
    assert.equal(await node("R").locator(".part-dims").innerText(), "[3]");
    assert.equal(
      await page
        .locator('.react-flow__edge[data-id="source.n|R[1].p"], .react-flow__edge[data-id="R[3].n|source.p"]')
        .count(),
      2,
    );
    assert.equal(await page.locator('.react-flow__edge[data-id="R[1].n|R[2].p"]').count(), 0);
    // the conditional: dashed, with its condition
    assert.match((await node("ground").getAttribute("class"))!, /part-cond/);
    assert.equal(await node("ground").locator(".part-if").innerText(), "if useGround");
    // ⋯ says so: all drawn as declared
    await page.keyboard.press("Control+.");
    await page.locator('.notch-full button[aria-label^="More: Export"]').click();
    await page.getByText("all drawn as declared · R[3] an array of 3 · ground if useGround").waitFor();
    await page.keyboard.press("Escape");
    await page.keyboard.press("Control+.");
    await shot(page, "diagram-arrays");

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
    // a wire dropped on sum.u, an array port: which element (two taken), or + u[3], which sets nu = 3 too
    const centre = async (loc: ReturnType<typeof page.locator>) => {
      const b = (await loc.boundingBox())!;
      return [b.x + b.width / 2, b.y + b.height / 2] as const;
    };
    const [fx, fy] = await centre(node("const").locator('.react-flow__handle[data-handleid="y"]'));
    const [tx, ty] = await centre(node("sum").locator('.react-flow__handle[data-handleid="u"]'));
    await page.mouse.move(fx, fy);
    await page.mouse.down();
    await page.mouse.move((fx + tx) / 2, (fy + ty) / 2, { steps: 5 });
    await page.mouse.move(tx, ty, { steps: 5 });
    await page.mouse.up();
    const picker = page.getByRole("menu", { name: "Element of sum.u" });
    await picker.waitFor();
    assert.match(await picker.innerText(), /Connect const\.y to sum\.u\[ \]/);
    assert.deepEqual(
      await picker
        .getByRole("menuitem")
        .evaluateAll((els) =>
          els.map((e) => [(e as HTMLElement).innerText.replace(/\s+/g, " ").trim(), e.getAttribute("aria-disabled")]),
        ),
      [
        ["u[1] sine.y", "true"],
        ["u[2] step.y", "true"],
        ["+ u[3] nu = 3", null],
      ],
    );
    await shot(page, "diagram-port-pick");
    await picker.getByRole("menuitem", { name: /\+ u\[3\]/ }).click();
    await page.locator('.react-flow__edge[data-id="const.y|sum.u[3]"]').waitFor({ timeout: 30_000 });
    // sum2(nu = nIn): the size is the model's, so its taken elements show and nothing grows it over nIn
    const [sx, sy] = await centre(node("sum2").locator('.react-flow__handle[data-handleid="u"]'));
    const [gx, gy] = await centre(node("const").locator('.react-flow__handle[data-handleid="y"]'));
    await page.mouse.move(gx, gy);
    await page.mouse.down();
    await page.mouse.move((gx + sx) / 2, (gy + sy) / 2, { steps: 5 });
    await page.mouse.move(sx, sy, { steps: 5 });
    await page.mouse.up();
    const picker2 = page.getByRole("menu", { name: "Element of sum2.u" });
    await picker2.waitFor();
    assert.deepEqual(
      await picker2
        .getByRole("menuitem")
        .evaluateAll((els) =>
          els.map((e) => [(e as HTMLElement).innerText.replace(/\s+/g, " ").trim(), e.getAttribute("aria-disabled")]),
        ),
      [
        ["u[1] sine.y", "true"],
        ["u[2] step.y", "true"],
        ["+ u[3] nu = nIn: change nIn", "true"],
      ],
    );
    await page.keyboard.press("Escape");
    assert.match(await omc("list(Mixer)"), /MultiSum sum2\(nu = nIn\)/);
    // the elements' wires are drawn to the port (sum.u[1] wasn't: no handle is named u[1])
    assert.equal(
      await page
        .locator('.react-flow__edge[data-id="sine.y|sum.u[1]"], .react-flow__edge[data-id="step.y|sum.u[2]"]')
        .count(),
      2,
    );
    assert.match(await omc("list(Mixer)"), /MultiSum sum\(nu = 3\)[\s\S]*connect\(const\.y, sum\.u\[3\]\)/);
    // the model's own Diagram(graphics): its Text and dashed Rectangle, under the parts
    assert.ok(
      (await page.locator(".diagram-art text").evaluateAll((t) => t.map((e) => e.textContent))).includes(
        "Mixer: two signals drive a resistor chain",
      ),
    );
    assert.equal(await page.locator(".diagram-art rect").count(), 1);
    // T, then a press on the diagram: a Text, and what the Diagram had stays
    await page.getByRole("button", { name: "Text on the diagram", exact: true }).click();
    const box = (await page.locator(".react-flow__pane").boundingBox())!;
    await page.mouse.click(box.x + box.width / 2, box.y + 80);
    await page.locator(".diagram-art text", { hasText: "A note" }).waitFor({ timeout: 30_000 });
    const text = await omc("list(Mixer)");
    assert.match(text, /textString = \\"A note\\"/);
    assert.match(
      text,
      /Text\(extent = \{\{-100, 60\}, \{100, 40\}\}, textString = \\"Mixer: two signals drive a resistor chain\\"\)/,
    );
    // what the Diagram had keeps its words: its own source, not omc's values ("gain " + String(g), not "gain 2")
    assert.match(
      text,
      /Rectangle\(extent = \{\{-96, 34\}, \{-56, -34\}\}, lineColor = \{0, 0, 255\}, pattern = LinePattern.Dash\)/,
    );
    assert.match(text, /textString = \\"gain \\" \+ String\(g\)/);
    await shot(page, "diagram-graphics");

    // its popover: each, or per element. Per element edits one element and keeps the others as written (2*R0 too);
    // each writes each R; undo puts back what was there, each or not
    const decl = async () => /Resistor R\[3\]\(([^)]*)\)/.exec(await omc("list(Mixer)"))?.[1];
    // omc has it, and the canvas settled on it (an undo step is the canvas once it settles, 300 ms)
    const until = async (want: string) => {
      for (let i = 0; i < 40 && (await decl()) !== want; i++) await page.waitForTimeout(250);
      assert.equal(await decl(), want);
      await page.waitForTimeout(1000);
    };
    await node("R").click();
    const pop = page.getByRole("dialog", { name: "R parameters" });
    assert.match(await pop.locator(".studio-popover-head").innerText(), /R\[3\][\s\S]*Resistor · an array/);
    assert.equal(
      await pop.getByRole("radio", { name: "per element" }).getAttribute("aria-checked"),
      "true",
      "as the text has it",
    );
    assert.equal(await pop.getByLabel("R[1].R", { exact: true }).inputValue(), "10");
    assert.equal(await pop.getByLabel("R[2].R", { exact: true }).innerText(), "2*R0", "an expression shows as written");
    await pop.getByLabel("R[3].R", { exact: true }).fill("33");
    await until("R = {10, 2*R0, 33}");
    await shot(page, "diagram-array-popover");
    await pop.getByRole("radio", { name: "each" }).click();
    assert.match(await pop.innerText(), /each R/);
    await pop.getByLabel("R.R", { exact: true }).fill("5");
    await until("each R = 5");
    // 1k is 1000; what isn't a number says so (#155)
    await pop.getByLabel("R.R", { exact: true }).fill("1k");
    await page.keyboard.press("Enter");
    await until("each R = 1000");
    await pop.getByLabel("R.R", { exact: true }).fill("1x");
    await page.keyboard.press("Enter");
    assert.match(await pop.getByRole("alert").innerText(), /Not a number/);
    assert.equal(await decl(), "each R = 1000");
    await page.keyboard.press("Escape");
    await page.locator(".canvas").focus();
    await page.keyboard.press("Control+z");
    await until("each R = 5");
    await page.keyboard.press("Control+z");
    await until("R = {10, 2*R0, 33}");
    await page.keyboard.press("Control+z");
    await until("R = {10, 2*R0, 22}");
  } finally {
    await browser?.close();
    server?.kill();
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
