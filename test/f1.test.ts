// F1 and the docs window (paperboat-ui docs/export.md), on the built page (npm run build, which exports docs/ into
// dist/docs) against tank.ts's stand-in for the server, with one part in Tank: F1 opens the guide at the page of the
// panel or dialog one is in and closes it again; on a part, a class in the Library or a name in the text it is the
// class's documentation. A message's Learn more, Help › Articula docs and Ctrl K open the window too, it needs no other
// host, and the diagram keeps its keys beside it. Last, the server: it serves the guide, and a page that isn't there is
// a 404. Needs a Chrome or Chromium (set CHROME); skipped without it or dist/.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import type { Page, WebSocketRoute } from "playwright-core";
import { nameAt } from "../src/shell/f1.ts";
import { dist, launch, serverEnv, shot, skipBuilt, skipServer, startServer, stop, tempDir } from "./browser.ts";
import { HELD, openTank, reply } from "./tank.ts";

const INSTANCE = { name: "Tank", elements: [{ $kind: "component", name: "valve", type: "Tank.Valve" }] };

/** The export's help.json: each help id's page and heading. */
const places = () =>
  (JSON.parse(fs.readFileSync(path.join(dist, "docs/reader/help.json"), "utf8")) as { help: Record<string, string> })
    .help;
/** Where the window's frame stands on a help id's page. */
const place = (id: string) => {
  const [page, heading] = places()[id]!.split("#");
  return `/docs/${page}.html${heading ? `#${heading}` : ""}`;
};

/** Waits for the window to show `where`, drawn as the app's own. */
async function stands(page: Page, where: string) {
  const at = () =>
    page.evaluate(() => {
      const frame = document.querySelector<HTMLIFrameElement>(".pb-docs-window:not(.closed) iframe");
      const at = frame?.contentWindow?.location;
      return frame?.contentDocument?.getElementById("pb-app-look") ? `${at!.pathname}${at!.hash}` : "no window";
    });
  for (let i = 0; i < 150 && (await at()) !== where; i++) await page.waitForTimeout(100);
  assert.equal(await at(), where);
}
const closed = (page: Page) => page.locator(".pb-docs-window.closed").waitFor({ state: "attached" });
/** F1 with the focus on `selector`: the window opens at `id`'s page, and F1 there closes it. */
async function opens(page: Page, selector: string, id: string) {
  await page.locator(selector).first().focus();
  assert.equal(
    await page.evaluate(() => document.activeElement?.closest("[data-help]")?.getAttribute("data-help")),
    id,
  );
  await page.keyboard.press("F1");
  await stands(page, place(id));
  await page.keyboard.press("F1");
  await closed(page);
}
/** F1 with the focus on `selector` (or where it is) opens Help on `query`, a class's documentation. */
async function explains(page: Page, query: string, selector?: string) {
  if (selector) await page.locator(selector).first().focus();
  await page.keyboard.press("F1");
  const help = page.getByRole("dialog", { name: "Help" });
  await help.waitFor();
  assert.equal(await help.locator("input").first().inputValue(), query);
  // the first Escape empties the search, the next closes (the kit's find field)
  await page.keyboard.press("Escape");
  assert.equal(await help.locator("input").first().inputValue(), "");
  await page.keyboard.press("Escape");
  await help.waitFor({ state: "detached" });
}

test("a name in the text: the one the caret is in or just after, never a reserved word", () => {
  const line = '  Modelica.Blocks.Sources.Step step1(height = 2) "a step";';
  assert.equal(nameAt(line, 5), "Modelica.Blocks.Sources.Step");
  assert.equal(nameAt(line, 30), "Modelica.Blocks.Sources.Step");
  assert.equal(nameAt(line, 33), "step1");
  assert.equal(nameAt("equation", 3), undefined);
  assert.equal(nameAt("  x = 1;", 6), undefined);
});

test("F1 by where one is: the guide's page of a panel or dialog, a class's own documentation on a class", {
  skip: skipBuilt,
  timeout: 180_000,
}, async () => {
  const browser = await launch();
  try {
    const page = await browser.newPage({ viewport: { width: 1400, height: 900 } });
    const errors: string[] = [];
    const outside: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    page.on(
      "request",
      (r) => /^https?:/.test(r.url()) && !r.url().startsWith("http://articula.test/") && outside.push(r.url()),
    );
    const asked: string[] = [];
    const sockets: WebSocketRoute[] = [];
    await openTank(
      page,
      dist,
      (m) => {
        asked.push(m.expr ?? m.op);
        // a new model is refused, as articula-server refuses with a message of its catalogue
        if ((m as { new?: boolean }).new) {
          const no = JSON.stringify({ id: m.id, ok: false, error: "no folder /gone", msg: "articula.msg.no-folder" });
          for (const ws of sockets) ws.send(no); // whichever of the page's connections asked
          return HELD;
        }
        return m.expr === "getModelInstance(Tank)" ? JSON.stringify(JSON.stringify(INSTANCE)) : reply(m);
      },
      "",
      (ws) => void sockets.push(ws),
    );
    const part = page.locator('.react-flow__node[data-id="valve"]');
    await part.waitFor();

    // the panels: Files, Simulate, the model with nothing picked
    await opens(page, '[role="treeitem"]', "articula.panel.files");
    await opens(page, `[data-help="articula.panel.simulate"] button:visible:enabled`, "articula.panel.simulate");
    await opens(page, '[data-testid="canvas"]', "articula.panel.stage");

    // a part of the diagram, and its popover: the class's own documentation, and no window
    await part.click();
    await explains(page, "Tank.Valve");
    await part.click();
    // (a part with parameters has fields there; this one has none to take the focus)
    await page.locator(".studio-popover").evaluate((e: HTMLElement) => ((e.tabIndex = -1), e.focus()));
    await explains(page, "Tank.Valve");

    // the Library: its page, a class in the tree, a part's card
    await page.getByRole("tab", { name: "Library" }).click();
    const search = page.locator(`[data-help="articula.panel.library"] input`).first();
    await search.waitFor();
    await opens(page, `[data-help="articula.panel.library"] input`, "articula.panel.library");
    await explains(page, "Modelica", ".tree-row[data-f1-class] .tree-name");
    await search.fill("Resistor");
    await page.locator(".library-card").first().waitFor();
    await explains(page, "Modelica.Electrical.Analog.Basic.Resistor", ".library-card");

    // the text: a name, then a reserved word
    await page.getByRole("radio", { name: "Text" }).click();
    const lines = page.locator(".stage-text .cm-line");
    await lines.filter({ hasText: "Real h" }).click();
    await page.keyboard.press("Home");
    await page.keyboard.press("ArrowRight");
    await explains(page, "Real");
    await lines.filter({ hasText: "equation" }).click();
    await page.keyboard.press("F1");
    await stands(page, place("articula.panel.stage"));
    await shot(page, "f1-text");
    // × in the reader's bar, then Esc in it
    await page.frameLocator(".pb-docs-frame").getByRole("button", { name: /close/i }).click();
    await closed(page);
    await page.keyboard.press("F1");
    await stands(page, place("articula.panel.stage"));
    await page.keyboard.press("Escape");
    await closed(page);

    // the diagram keeps its keys while the window is open beside it
    await page.getByRole("radio", { name: "Diagram" }).click();
    await page.locator(".react-flow__pane").click({ position: { x: 20, y: 200 } }); // nothing picked
    await page.keyboard.press("F1");
    await stands(page, place("articula.panel.stage"));
    await shot(page, "f1-diagram");
    await part.click();
    // the window is read beside the work: moving or sizing it leaves the part's popover open, and so does a right
    // click elsewhere (paperboat-ui#818)
    const popover = page.locator(".studio-popover");
    await popover.waitFor();
    const docs = page.locator(".pb-docs-window:not(.closed)");
    for (const handle of [".pb-docs-grip, .pb-docs-head", ".pb-docs-edge.se"]) {
      const before = await docs.boundingBox();
      const box = (await page.locator(handle).first().boundingBox())!;
      const [x, y] = [box.x + box.width / 2, box.y + box.height / 2];
      await page.mouse.move(x, y);
      await page.mouse.down();
      await page.mouse.move(x - 30, y - 20, { steps: 5 });
      await page.mouse.up();
      assert.notDeepEqual(await docs.boundingBox(), before, `${handle} moves or sizes the window`);
      assert.equal(await popover.count(), 1, `the popover stays after ${handle}`);
    }
    await page.locator(".react-flow__pane").click({ button: "right", position: { x: 20, y: 200 } });
    assert.equal(await popover.count(), 1, "the popover stays after a right click");
    asked.length = 0;
    await page.keyboard.press("r");
    await assertSoon(() => asked.some((e) => /^updateComponent/.test(e)), `R turns the part: ${asked.join("\n")}`);
    await page.locator(".pb-docs-window:not(.closed)").waitFor();
    await page.keyboard.press("Escape"); // the popover's
    await page.locator(".studio-popover").waitFor({ state: "detached" });
    await page.locator('[data-testid="canvas"]').focus();
    await page.keyboard.press("Escape");
    await closed(page);

    // a dialog: Ctrl K, then Settings
    await page.keyboard.press("Control+k");
    await page.getByRole("combobox").waitFor();
    await page.keyboard.press("F1");
    await stands(page, place("articula.dialog.search"));
    await page.keyboard.press("F1");
    await closed(page);
    await page.keyboard.press("Escape");
    await page.keyboard.press("Control+Comma");
    const settings = page.getByRole("dialog", { name: "Settings" });
    await settings.waitFor();
    await opens(page, `[role="dialog"][aria-label="Settings"] button, .modal button`, "articula.dialog.settings");
    await page.keyboard.press("Escape");
    await settings.waitFor({ state: "detached" });

    // Help › Articula docs, on the page it was left on; Ctrl K's entry
    await page.getByRole("menuitem", { name: "Help" }).click();
    await page.getByRole("menuitem", { name: /Articula docs/ }).click();
    await stands(page, place("articula.dialog.settings"));
    await page.keyboard.press("Escape");
    await closed(page);
    await page.keyboard.press("Control+k");
    await page.keyboard.type("Articula docs");
    await page.getByRole("option", { name: /^Articula docs/ }).waitFor();
    await page.keyboard.press("Enter");
    await page.locator(".pb-docs-window:not(.closed)").waitFor();
    await page.keyboard.press("Escape");
    await closed(page);

    // a message's Learn more
    await page.getByRole("menuitem", { name: "File" }).click();
    await page.getByRole("menuitem", { name: /New model/ }).click();
    await page.getByRole("dialog", { name: "New model" }).getByRole("button", { name: "Create" }).click();
    await page.locator(".toast", { hasText: "no folder /gone" }).getByRole("button", { name: "Learn more" }).click();
    await stands(page, place("articula.msg.no-folder"));
    await shot(page, "f1-learn-more");

    assert.deepEqual(outside, []);
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
  }
});

test("on a phone the window covers the app; a copy without docs says so and offers the shortcuts", {
  skip: skipBuilt,
  timeout: 120_000,
}, async () => {
  const browser = await launch();
  try {
    const narrow = await browser.newPage({ viewport: { width: 390, height: 780 }, colorScheme: "dark" });
    await openTank(narrow, dist);
    await narrow.keyboard.press("F1");
    const window = narrow.locator(".pb-docs-window.narrow:not(.closed)");
    await window.waitFor();
    await narrow.frameLocator(".pb-docs-frame").locator("article.pb-reader-doc h1").first().waitFor();
    assert.ok((await window.boundingBox())!.width > 340, "it covers the window");
    await shot(narrow, "f1-narrow-dark");

    const bare = await browser.newPage({ viewport: { width: 1400, height: 900 } });
    await openTank(bare, dist);
    await bare.route("http://articula.test/docs/**", (r) => r.fulfill({ status: 404 }));
    await bare.keyboard.press("F1");
    const none = bare.locator(".pb-docs-window");
    await none.getByText("This copy has no docs").waitFor();
    await none.getByRole("button", { name: "Keyboard shortcuts" }).click();
    await bare.getByRole("dialog", { name: "Settings" }).waitFor();
    await closed(bare);
  } finally {
    await browser.close();
  }
});

test("the server serves the guide, and a page that isn't there is a 404", {
  skip: skipServer("f1.test.ts"),
  timeout: 60_000,
}, async () => {
  const tmp = tempDir("articula-f1-");
  const server = await startServer(tmp, serverEnv(tmp), { quiet: true });
  try {
    const get = async (file: string) => {
      const res = await fetch(`${server.url}docs/${file}`);
      return [res.status, res.headers.get("content-type")];
    };
    assert.deepEqual(await get("reader/help.json"), [200, "application/json"]);
    assert.deepEqual(await get("getting-started.html?embed"), [200, "text/html; charset=utf-8"]);
    const picture = fs
      .readdirSync(path.join(dist, "docs/shots"), { recursive: true })
      .find((f) => String(f).endsWith(".webp"));
    assert.deepEqual(await get(`shots/${picture}`), [200, "image/webp"]);
    assert.equal((await get("no-such-page.html"))[0], 404);
    assert.equal((await get(""))[0], 404);
  } finally {
    await stop(server.process);
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

/** Waits up to 10 s for `is`. */
async function assertSoon(is: () => boolean, what: string) {
  for (let i = 0; i < 100 && !is(); i++) await new Promise((ok) => setTimeout(ok, 100));
  assert.ok(is(), what);
}
