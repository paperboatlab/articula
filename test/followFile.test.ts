// End to end in a browser (articula#615): the diagram and the icon follow a file that another program writes, as the Text
// tab does, while nothing is unsaved in the window. Needs the built page (npm run build), the built server (npm run
// build:server), omc (paperboat's omc runtime) and a Chrome or Chromium; skipped without.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import type { Page } from "playwright-core";
import { skipServer, startApp, tempDir } from "./browser.ts";
import { openNotch } from "./notch-open.ts";

const skip = skipServer("followFile.test.ts", { omc: true });

const at = (x: number, y = 0) =>
  `annotation(Placement(transformation(extent = {{${x - 10}, ${y - 10}}, {${x + 10}, ${y + 10}}})))`;
const rig = (says: { c?: string; d?: string; more?: string; name?: string } = {}) => `// written by hand
model ${says.name ?? "Rig"}
  Modelica.Blocks.Sources.Constant one(k = 1) ${at(-70)};
  Modelica.Blocks.Math.Gain c(k = ${says.c ?? "2"}) ${at(0)}; // the first
  Modelica.Blocks.Math.Gain d(k = 3) ${says.d ?? at(70)};${says.more ?? ""}
equation
  connect(c.y, d.u);
  annotation(Icon(graphics = {Rectangle(extent = {{-80, 80}, {80, -80}})}));
end ${says.name ?? "Rig"};
`;

const node = (page: Page, part: string) => page.locator(`.react-flow__node[data-id="${part}"]`);

async function until(what: string, right: () => Promise<boolean> | boolean) {
  for (let i = 0; i < 80; i++) {
    if (await right()) return;
    await new Promise((r) => setTimeout(r, 250));
  }
  assert.fail(what);
}

async function open(prefix: string, text = rig()) {
  const tmp = tempDir(prefix);
  const file = path.join(tmp, "work", "Rig.mo");
  fs.mkdirSync(path.dirname(file));
  fs.writeFileSync(file, text);
  fs.writeFileSync(
    path.join(tmp, "work", "Pump.mo"),
    `model Pump\n  Modelica.Blocks.Math.Gain p ${at(0)};\nend Pump;\n`,
  );
  const { page, close } = await startApp(file, tmp);
  await node(page, "one").waitFor({ timeout: 120_000 });
  await page.waitForTimeout(1500); // the first layout settles
  const place = (part: string) => node(page, part).evaluate((n) => (n as HTMLElement).style.transform);
  const zoom = () => page.locator(".react-flow__viewport").evaluate((v) => (v as HTMLElement).style.transform);
  const marked = async () => (await page.title()).startsWith("●");
  const view = (name: string) => page.getByRole("radio", { name, exact: true }).click();
  const notice = page.locator(".stage .notice");
  /** The part one row down, unsaved. */
  const drag = async (part: string) => {
    const height = async () => Number(/, (.+)px/.exec(await place(part))![1]);
    const was = await height();
    const box = (await node(page, part).boundingBox())!;
    await page.mouse.move(box.x + 14, box.y + 8);
    await page.mouse.down();
    await page.mouse.move(box.x + 14, box.y + 108, { steps: 8 });
    await page.mouse.up();
    // it is let go between two lines of the grid, and stands on one once the model is read again
    await until("moved", async () => {
      const by = (await height()) - was;
      return by > 0 && by % 20 === 0 && (await marked());
    });
  };
  return {
    page,
    close,
    file,
    place,
    zoom,
    marked,
    view,
    notice,
    drag,
    write: (t: string) => fs.writeFileSync(file, t),
  };
}

test("the diagram and the icon follow the file, and the zoom, the picked part and an open dialog stay (#615)", {
  skip,
  timeout: 300_000,
}, async () => {
  const { page, close, file, place, zoom, marked, view, write, drag } = await open("articula-follow-");
  try {
    // an edit of one's own, saved, for the undo below
    const [first, still] = [await place("one"), await place("d")];
    await drag("one");
    await page.keyboard.press("ControlOrMeta+s");
    await until("saved", async () => !(await marked()));
    const moved = await place("one");
    assert.notEqual(moved, first);
    const mine = fs.readFileSync(file, "utf8");

    // the dialog of a part, with a value typed and not applied
    await page.mouse.move(700, 500);
    await page.keyboard.press("Escape");
    await node(page, "c").dblclick({ position: { x: 14, y: 8 } });
    const dialog = page.getByRole("dialog").filter({ has: page.getByRole("tab", { name: "General" }) });
    await dialog.waitFor();
    const field = dialog.locator("input").first();
    await field.fill("42");
    const seen = await zoom();
    write(mine.replace(at(70), at(70, -60)));
    await until("the part moves", async () => (await place("d")) !== still);
    assert.equal(await field.inputValue(), "42", "what was typed stays");
    assert.equal(await zoom(), seen, "and so does the view");
    assert.match((await node(page, "c").getAttribute("class"))!, /\bselected\b/);
    assert.ok(!(await marked()), "nothing of it is unsaved here");
    await page.keyboard.press("Escape");
    await dialog.waitFor({ state: "detached" });

    // Ctrl Z takes back one's own move, and not what came from outside
    const theirs = await place("d");
    await page.locator(".canvas").focus();
    await page.keyboard.press("ControlOrMeta+z");
    await until("one's own is taken back", async () => (await place("one")) === first);
    assert.equal(await place("d"), theirs);
    await page.keyboard.press("ControlOrMeta+s");
    await until("saved", async () => !(await marked()));
    assert.equal(fs.readFileSync(file, "utf8"), rig({ d: at(70, -60) }));

    // the icon, and a part that is new, or gone while it is picked
    await view("Icon");
    const layers = page.locator('[aria-label="Layers"] > .item-row');
    await layers.first().waitFor();
    assert.equal(await layers.count(), 1);
    const picked = page.locator('[aria-label="Layers"] > .item-row[aria-selected="true"]');
    await layers.first().click();
    const shape = (await picked.innerText()).trim().split("\n")[0]!;
    write(rig().replace("graphics = {", "graphics = {Line(points = {{-50, 0}, {50, 0}}), "));
    await until("the new layer shows", async () => (await layers.count()) === 2);
    assert.equal(await picked.count(), 1);
    assert.match(await picked.innerText(), new RegExp(shape), "the picked shape is the one it was");
    await view("Diagram");
    await node(page, "c").dblclick({ position: { x: 14, y: 8 } });
    await dialog.waitFor();
    write(
      rig({ more: `\n  Modelica.Blocks.Math.Gain e(k = 4) ${at(0, 60)};` })
        .replace(/.*Gain c.*\n/, "")
        .replace(/.*connect.*\n/, ""),
    );
    await node(page, "e").waitFor({ timeout: 20_000 });
    assert.equal(await node(page, "c").count(), 0);
    assert.equal(await dialog.count(), 0, "the dialog of a part that is gone closes");
    const parts = await page.locator(".react-flow__node[data-id]").count();
    // Delete, of nothing: the picked part went. Not even for a moment is something unsaved (#666)
    await page.evaluate(() => {
      const titles: string[] = ((window as unknown as { titles: string[] }).titles = []),
        was = document.title;
      new MutationObserver(() => document.title !== was && titles.push(document.title)).observe(document.head, {
        subtree: true,
        childList: true,
        characterData: true,
      });
    });
    await page.keyboard.press("Delete");
    await page.waitForTimeout(1500);
    const titles = await page.evaluate(() => (window as unknown as { titles: string[] }).titles);
    assert.deepEqual(titles, [], "the window's title doesn't change");
    assert.ok(!(await marked()), "nothing of it is unsaved");
    assert.equal(await page.locator(".react-flow__node[data-id]").count(), parts, "and nothing else goes");
  } finally {
    await close();
  }
});

test("with something unsaved nothing changes, a save joins both, and once it is undone the file is followed (#615)", {
  skip,
  timeout: 300_000,
}, async () => {
  const { page, close, file, place, marked, view, write, drag } = await open("articula-follow-unsaved-");
  try {
    const [first, still] = [await place("one"), await place("d")];
    await drag("one");
    const mine = await place("one");
    write(rig({ d: at(70, -60) }));
    await page.waitForTimeout(5000);
    assert.equal(await place("d"), still, "nothing moves under unsaved work");
    assert.equal(await place("one"), mine);
    await page.keyboard.press("ControlOrMeta+s");
    await until("the save shows both", async () => !(await marked()) && (await place("d")) !== still);
    assert.equal(await place("one"), mine);
    const both = fs.readFileSync(file, "utf8");
    assert.ok(both.includes(at(70, -60)) && !both.includes(at(-70)), both);
    await page.waitForTimeout(1000);

    // moved, changed outside, taken back: nothing is unsaved, and the file shows
    await drag("one");
    write(both.replace("k = 3", "k = 33").replace(at(70, -60), at(70, 60)));
    const before = await place("d");
    await page.waitForTimeout(2500);
    assert.equal(await place("d"), before);
    await page.keyboard.press("ControlOrMeta+z");
    await until("the file shows once all is undone", async () => (await place("d")) !== before);
    assert.equal(await place("one"), mine);
    assert.ok(!(await marked()));

    // an icon that is drawn and not saved is unsaved too
    await view("Icon");
    await page.locator('[aria-label="Layers"] > .item-row').first().click();
    await page.getByRole("radio", { name: "stroke: red" }).click();
    await until("drawn", marked);
    write(rig({ c: "7" }));
    await page.waitForTimeout(3000);
    assert.ok(await marked());
    await page.keyboard.press("ControlOrMeta+s");
    await until("saved", async () => !(await marked()));
    assert.equal(
      fs.readFileSync(file, "utf8"),
      rig({ c: "7" }).replace("{80, -80}}", "{80, -80}}, lineColor = {185, 28, 28}"),
    );
    assert.ok(first);
  } finally {
    await close();
  }
});

test("half-typed text, another name for the class and a file that is gone leave the window its last picture (#615)", {
  skip,
  timeout: 300_000,
}, async () => {
  const { page, close, file, place, marked, view, notice, write } = await open("articula-follow-gone-");
  try {
    const still = await place("d");
    // half typed: the run key says why, and the diagram stays until the text can be read
    write(rig({ d: at(70, -60) }).replace("connect(c.y, d.u);", "connect(c.y, "));
    await page.getByText("text doesn't parse").first().waitFor({ timeout: 20_000 });
    assert.equal(await place("d"), still);
    assert.equal(await notice.count(), 0);
    write(rig({ d: at(70, -60) }));
    await until("it can be read again", async () => (await place("d")) !== still);
    await page.getByText("text doesn't parse").first().waitFor({ state: "detached", timeout: 20_000 });

    const now = await place("d");
    write(rig({ name: "Bench" }));
    await notice.getByText("Rig isn't in Rig.mo any more").waitFor({ timeout: 20_000 });
    assert.equal(await place("d"), now);
    assert.ok(!(await marked()));
    write(rig());
    await until("back", async () => (await place("d")) === still);
    assert.equal(await notice.count(), 0);

    fs.rmSync(file);
    await notice.getByText("Rig isn't in Rig.mo any more").waitFor({ timeout: 20_000 });
    assert.equal(await place("d"), still);
    await view("Icon");
    await view("Diagram");
    assert.equal(await node(page, "one").count(), 1);
    write(rig({ d: at(70, 60) }));
    await until("the file is back", async () => (await place("d")) !== still);
    assert.equal(await notice.count(), 0);

    // changed while another file shows
    const row = (name: string) => page.locator(`.file-row[data-path$="/work/${name}"]`);
    await row("Pump.mo").click();
    await node(page, "p").waitFor({ timeout: 20_000 });
    write(rig());
    await row("Rig.mo").click();
    await until(
      "the file as it is by now",
      async () => (await node(page, "d").count()) > 0 && (await place("d")) === still,
    );
  } finally {
    await close();
  }
});

test("a file that is gone is written only by Save as, and a reload makes none (#639)", {
  skip,
  timeout: 300_000,
}, async () => {
  const { page, close, file, marked, view, drag, write } = await open("articula-follow-again-");
  try {
    const banner = page.locator(".pb-banner", { hasText: "This file is no longer there" });
    /** Ctrl S is Save as (in a browser a download), with `mine` in it, and nothing is written where the file was. */
    const saved = async (mine: string) => {
      await banner.waitFor({ timeout: 20_000 });
      const down = page.waitForEvent("download");
      await page.keyboard.press("ControlOrMeta+s");
      const text = fs.readFileSync(await (await down).path(), "utf8");
      assert.ok(text.includes(mine), text);
      assert.ok(!fs.existsSync(file));
    };

    // a part that was moved
    await drag("one");
    await until("moved", marked);
    fs.rmSync(file);
    await saved("Constant one");

    // it is put back, and typed text is kept the same way
    write(rig());
    await banner.waitFor({ state: "detached", timeout: 20_000 });
    await view("Text");
    const code = page.getByRole("textbox", { name: "Modelica source editor" });
    await code.getByText("model Rig").waitFor({ timeout: 20_000 });
    await until("the move is in the file", async () => !(await marked()));
    await code.click();
    await page.keyboard.press("ControlOrMeta+End");
    await page.keyboard.type("// typed");
    await until("typed", marked);
    fs.rmSync(file);
    await saved("// typed");

    // the window's own first file, gone as the page is loaded again: no empty one of its name
    await page.reload();
    await page.locator('.file-row[data-path$="/work/Pump.mo"]').waitFor({ timeout: 60_000 });
    await page.waitForTimeout(3000);
    assert.ok(!fs.existsSync(file));
  } finally {
    await close();
  }
});

test("code that comes from outside asks to be allowed, and again when it changes; a run ends before its model is read again (#615)", {
  skip,
  timeout: 300_000,
}, async () => {
  // every input wired: it runs
  const whole = (says: Parameters<typeof rig>[0] = {}) =>
    rig(says).replace("equation\n", "equation\n  connect(one.y, c.u);\n");
  const { page, close, place, marked, write } = await open("articula-follow-code-", whole());
  try {
    const notice = page.locator(".code-notice");
    const still = await place("d");
    // a run: the model stays as it was started until it ends
    await page.locator(".notch-peek").getByText("balanced").waitFor({ timeout: 120_000 });
    await openNotch(page);
    await page.locator(".notch-full").getByRole("button", { name: "Simulate", exact: true }).click();
    const ended = async () => /completed/.test((await page.locator(".sim-status").allInnerTexts()).join());
    await page.waitForTimeout(500);
    write(whole({ d: at(70, -60) }));
    await until("the file shows after the run", async () => {
      if ((await place("d")) === still) return false;
      assert.ok(await ended(), "the run had ended");
      return true;
    });

    const code = (mark: string) =>
      whole({
        d: at(70, 60),
        more: `
  function f
    output Real y;
    external "C" y = ${mark}() annotation(Include = "static double ${mark}(void) { return 1; }");
  end f;
  parameter Real v = f();`,
      });
    const was = await place("d");
    write(code("one"));
    await notice.waitFor({ timeout: 30_000 });
    await until("the parts show as they are in the file", async () => (await place("d")) !== was);
    assert.equal(await page.locator(".react-flow__node").count(), 3);
    await notice.getByRole("button", { name: "Allow" }).click();
    await notice.waitFor({ state: "detached", timeout: 60_000 });
    write(code("two"));
    await notice.getByText("The code you allowed has changed.").waitFor({ timeout: 30_000 });
    write(whole());
    await notice.waitFor({ state: "detached", timeout: 30_000 });
    await until("the parts are back", async () => (await place("d")) === still);
    assert.ok(!(await marked()));
  } finally {
    await close();
  }
});
