// End to end in a browser (articula#610): on the Icon tab Ctrl Z and Edit › Undo take back the last change of the icon, and
// Redo brings it again. It goes on over a save, a parameter's new name, a shape that another window changed and a visit to
// another file, and leaves the diagram's own history alone. Needs the built page (npm run build), the built server (npm
// run build:server), omc (paperboat's omc runtime) and a Chrome or Chromium; skipped without.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { acrossIcon, openVariable, skipServer, startApp, tempDir } from "./browser.ts";

const skip = skipServer("iconUndo.test.ts", { omc: true });

const TANK = `within ;
model Tank "by hand"
  parameter Real k=1 "gain";
  Modelica.Blocks.Interfaces.RealInput u annotation (Placement(transformation(extent={{-120,-10},{-100,10}})));
  Modelica.Blocks.Math.Gain g(k=1)  annotation (Placement(transformation(extent={{-10,-10},{10,10}})));
  annotation (Icon(graphics={ // drawn in OMEdit
    Rectangle(extent={{-100,100},{100,-100}}, lineColor={0,0,0}),
    Text(extent={{-80,40},{80,20}}, textString="k = %k")}));
end Tank;
`;

test("Ctrl Z on the Icon tab takes back the last change of the icon, and Redo brings it again (#610)", {
  skip,
  timeout: 300_000,
}, async () => {
  const tmp = tempDir("articula-iundo-");
  const work = path.join(tmp, "work");
  fs.mkdirSync(work);
  const tank = path.join(work, "Tank.mo");
  const read = () => fs.readFileSync(tank, "utf8");
  fs.writeFileSync(tank, TANK);
  fs.writeFileSync(path.join(work, "Pipe.mo"), "model Pipe\nend Pipe;\n");
  const { page, url, close } = await startApp(tank, tmp);
  try {
    const view = (name: string) => page.getByRole("radio", { name, exact: true }).click();
    const marked = async () => (await page.title()).startsWith("● ");
    const until = async (ok: () => Promise<boolean>, what: string) => {
      for (let i = 0; i < 80 && !(await ok()); i++) await page.waitForTimeout(100);
      assert.ok(await ok(), what);
    };
    /** What the canvas draws: its shapes in their order and its pins, without what is chosen. */
    const look = (of = page) =>
      of.locator(".icon-stage").evaluate((svg) =>
        [...svg.children]
          .filter((e) => !/grid-dot|sel-box|icon-handle/.test(e.getAttribute("class") ?? ""))
          .map((e) => {
            const all = [...e.attributes].filter((a) => !/^(style|class)$/.test(a.name));
            return `${e.tagName} ${all.map((a) => a.value).join(" ")} ${e.textContent}`;
          })
          .join("\n"),
      );
    const at = async (x: number, y: number, of = page) => {
      const box = (await of.locator(".icon-stage").boundingBox())!;
      return [box.x + box.width * acrossIcon(x), box.y + (box.height * y) / 100] as const;
    };
    const drag = async (from: [number, number], to: [number, number], of = page) => {
      await of.mouse.move(...(await at(...from, of)));
      await of.mouse.down();
      await of.mouse.move(...(await at(...to, of)), { steps: 4 });
      await of.mouse.up();
    };
    const tool = (name: string, of = page) => of.getByRole("button", { name, exact: true }).first().click();
    /** Every look the icon had, one for each change. */
    const looks: string[] = [];
    const did = async (what: string, change: () => Promise<unknown>) => {
      const was = await look();
      await change();
      await until(async () => (await look()) !== was, `${what}: the icon changed`);
      looks.push(await look());
      await page.waitForTimeout(400); // changes close together are one step
    };
    const press = async (key: string, want: string, what: string) => {
      await page.keyboard.press(`ControlOrMeta+${key}`);
      await until(async () => (await look()) === want, `${what}: ${await look()}\nnot\n${want}`);
    };
    const menu = async (name: "Undo" | "Redo") => {
      await page.getByRole("menubar").getByRole("menuitem", { name: "Edit", exact: true }).click();
      const item = page.getByRole("menuitem", { name: new RegExp(`^${name}`) });
      const off = (await item.getAttribute("aria-disabled")) === "true" || (await item.isDisabled());
      return { off, item };
    };

    await page.locator('.react-flow__node[data-id="g"]').waitFor({ timeout: 120_000 });
    page.setDefaultTimeout(20_000);
    // a step of the diagram, which the Icon tab leaves alone
    await page.locator('.react-flow__node[data-id="g"]').click();
    await page.getByRole("dialog", { name: "g parameters" }).getByLabel("g.k", { exact: true }).fill("5");
    await page.keyboard.press("Enter");
    await page.keyboard.press("Escape");
    await until(marked, "the diagram changed");
    await page.keyboard.press("ControlOrMeta+s");
    await until(async () => !(await marked()), "saved");
    const start = read();

    await view("Icon");
    await page.locator(".icon-stage text").waitFor();
    looks.push(await look());
    assert.ok((await menu("Undo")).off, "nothing to take back yet");
    await page.keyboard.press("Escape");

    await did("a rectangle", async () => {
      await tool("rect");
      await drag([20, 60], [50, 80]);
      await tool("select");
    });
    await did("moved", () => drag([20, 70], [40, 70])); // by its edge: it has no fill
    await did("red", () => page.getByRole("radio", { name: "stroke: red" }).click());
    await did("a pin", async () => {
      const pin = (await page.locator(".icon-port").first().boundingBox())!;
      await page.mouse.move(pin.x + pin.width / 2, pin.y + pin.height / 2);
      await page.mouse.down();
      await page.mouse.move(...(await at(1, 25)), { steps: 4 });
      await page.mouse.up();
    });
    await did("deleted", async () => {
      await page.locator('[aria-label="Layers"] > .item-row').first().click();
      await page.keyboard.press("Delete");
    });

    // all the way back by the keys, and it is as it was saved
    for (let i = looks.length - 2; i >= 0; i--) await press("z", looks[i]!, `back to ${i}`);
    await until(async () => !(await marked()), "everything is taken back: nothing is unsaved");
    await page.keyboard.press("ControlOrMeta+z"); // one more than there is: not the diagram's
    await page.waitForTimeout(700);
    assert.ok(!(await marked()));
    assert.equal(read(), start);
    // and again by the menu
    for (let i = 1; i < looks.length; i++) {
      await (await menu("Redo")).item.click();
      await until(async () => (await look()) === looks[i], `again ${i}`);
    }
    assert.ok((await menu("Redo")).off, "no more to redo");
    await page.keyboard.press("Escape");

    // over a save: an undo is a new change, and a redo is what the file has
    await press("z", looks[4]!, "the deleted one is back");
    await page.keyboard.press("ControlOrMeta+s");
    await until(async () => !(await marked()), "saved");
    const saved = read();
    assert.match(saved, /Rectangle\([^)]*28/, "the red rectangle is in the file");
    await press("z", looks[3]!, "after a save");
    assert.ok(await marked(), "not saved");
    await press("Shift+z", looks[4]!, "again after a save");
    await until(async () => !(await marked()), "as the file has it");
    await press("Shift+z", looks[5]!, "and the one that was never saved");
    await press("z", looks[4]!, "back");

    // a parameter's new name stays, whatever step is taken back
    await page.keyboard.press("Alt+v"); // the Diagram, the panel on its Variables side
    await openVariable(page, "k");
    await page.getByLabel("Name of k", { exact: true }).fill("gain");
    await page.keyboard.press("Enter");
    await page.getByRole("radio", { name: "Icon", exact: true }).click();
    const now = (i: number) => looks[i]!.replace("k = k", "k = gain").replace("{k}", "{gain}");
    await until(async () => (await look()) === now(4), `the icon says the new name: ${await look()}`);
    await page
      .locator(".icon-stage")
      .focus()
      .catch(() => undefined);
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
    await press("z", now(3), "taken back under the new name");
    await press("Shift+z", now(4), "and again");
    await page.keyboard.press("ControlOrMeta+s");
    await until(async () => !(await marked()), "saved");

    // another file and back
    await page.getByRole("tab", { name: "Files" }).click();
    await page.locator('.file-row[data-path$="/Pipe.mo"]').dblclick();
    await page.getByRole("main", { name: "Pipe" }).waitFor();
    await page.keyboard.press("ControlOrMeta+z");
    await page.getByRole("tablist", { name: "Open models" }).getByRole("tab", { name: "Tank" }).click();
    await page.getByRole("main", { name: "Tank" }).waitFor();
    await until(async () => (await look()) === now(4), "as it was left");
    await press("z", now(3), "its history is there");
    await press("z", now(2), "and further back");
    await press("Shift+z", now(3), "again");
    await press("Shift+z", now(4), "again");

    // another window moves the text: that stays, and this window's steps go back without it
    const other = await page.context().newPage();
    await other.goto(url);
    await other.getByRole("radio", { name: "Icon", exact: true }).waitFor({ timeout: 60_000 });
    await other.getByRole("radio", { name: "Icon", exact: true }).click();
    await other.locator(".icon-stage text").waitFor();
    const text = (await other.locator(".icon-stage text").boundingBox())!;
    await other.mouse.move(text.x + text.width / 2, text.y + text.height / 2);
    await other.mouse.down();
    await other.mouse.move(text.x + text.width / 2, text.y + text.height / 2 + 60, { steps: 4 });
    await other.mouse.up();
    await other.keyboard.press("ControlOrMeta+s");
    await other.waitForFunction(() => !document.title.startsWith("● "));
    const theirs = await look(other);
    await other.close();
    await page.bringToFront();
    const texts = (all: string) =>
      all
        .split("\n")
        .filter((one) => one.startsWith("text"))
        .join();
    const rest = (all: string) =>
      all
        .split("\n")
        .filter((one) => !one.startsWith("text"))
        .join();
    const step = async (key: string, i: number) => {
      await page.keyboard.press(`ControlOrMeta+${key}`);
      await until(async () => rest(await look()) === rest(now(i)) && texts(await look()) === texts(theirs), `at ${i}`);
    };
    await until(async () => (await look()) === theirs, "their move shows by itself");
    assert.ok(!(await marked()));
    await step("z", 3);
    await page.keyboard.press("ControlOrMeta+s");
    await until(async () => !(await marked()), "saved");
    await step("z", 2);
    await step("Shift+z", 3);
    await until(async () => !(await marked()), "as the file has it, with theirs");
    await step("Shift+z", 4);
    await page.keyboard.press("ControlOrMeta+s");
    await until(async () => !(await marked()), "saved");

    // the diagram's own history is as it was: the value, and the name that a parameter got
    await view("Diagram");
    await page.locator('.react-flow__node[data-id="g"]').waitFor();
    await page.waitForTimeout(700);
    await page.locator(".canvas").focus();
    await page.keyboard.press("ControlOrMeta+z");
    await page.locator(".modelvars .var-row-name b", { hasText: /^k$/ }).waitFor();
    await page.keyboard.press("ControlOrMeta+z");
    await page.keyboard.press("ControlOrMeta+s");
    await until(async () => /g\(k ?= ?1\)/.test(read()) && !(await marked()), "the value is taken back");
    // and the icon's drawing is still there, under the old name again
    await view("Icon");
    await until(async () => rest(await look()) === rest(looks[4]!), "the icon is as it was drawn");
    assert.match(texts(await look()), /k = k|\{k\}/);

    // a drawing let go is a step too: by Load from disk after a change on disk, and by Don't save
    const files = async (name: string) => {
      await page.getByRole("tab", { name: "Files" }).click();
      await page.locator(`.file-row[data-path$="/${name}.mo"]`).dblclick();
      await page.getByRole("main", { name }).waitFor();
    };
    const drawing = async (tag: string, from: [number, number], to: [number, number]) => {
      const was = await look();
      await tool(tag);
      await drag(from, to);
      await tool("select");
      await until(async () => (await look()) !== was, tag);
      await page.waitForTimeout(400);
      return [was, await look()] as const;
    };
    const dropped = async (was: string, drew: string, what: string) => {
      await until(async () => (await look()) === was && !(await marked()), `${what}: as the file has it`);
      await page.waitForTimeout(400);
      await tool("select"); // off the files, whose Ctrl Z is their own
      await press("z", drew, `${what}: what was drawn`);
      assert.ok(await marked());
      await press("Shift+z", was, `${what}: the file's again`);
      await until(async () => !(await marked()), "as the file has it");
    };
    await view("Diagram");
    await page.locator('.react-flow__node[data-id="g"]').click();
    await page.getByRole("dialog", { name: "g parameters" }).getByLabel("g.k", { exact: true }).fill("7");
    await page.keyboard.press("Enter");
    await page.keyboard.press("Escape");
    await until(marked, "the diagram changed");
    await view("Icon");
    const [was, drew] = await drawing("ellipse", [60, 60], [80, 80]);
    fs.writeFileSync(
      tank,
      read()
        .replace(/g\(k ?= ?1\)/, "g(k = 9)")
        .replace('"by hand"', '"by somebody"'),
    );
    await page.waitForTimeout(500);
    await page.keyboard.press("ControlOrMeta+s");
    await page.getByRole("button", { name: "Load from disk" }).click();
    await dropped(was, drew, "Load from disk");
    const [file, more] = await drawing("rect", [5, 5], [15, 15]);
    await page.keyboard.press("ControlOrMeta+w");
    await page.getByRole("button", { name: "Don't save" }).click();
    await page.getByRole("main", { name: "Pipe" }).waitFor();
    await page.waitForTimeout(500); // after a shorter visit the kit's history doesn't come back (paperboat-ui#663)
    await files("Tank");
    await dropped(file, more, "Don't save");
    assert.match(read(), /by somebody/);
  } finally {
    await close();
  }
});

test("Ctrl Z on the Icon tab over a file that something else writes (#610, #615)", {
  skip,
  timeout: 300_000,
}, async () => {
  const tmp = tempDir("articula-ioutside-");
  const file = path.join(tmp, "work", "Tank.mo");
  fs.mkdirSync(path.dirname(file));
  const icon = (shapes: string[]) =>
    `model Tank // by hand\n  annotation (Icon(graphics={\n    ${shapes.join(",\n    ")}}));\nend Tank;\n`;
  const [plate, line] = ["Rectangle(extent={{-100,100},{100,-100}})", "Line(points={{-80,60},{80,60}})"];
  const moved = "Line(points={{-80,-60},{80,-60}})"; // what the other program makes of the line
  const read = () => fs.readFileSync(file, "utf8");
  fs.writeFileSync(file, icon([plate, line]));
  const { page, close } = await startApp(file, tmp);
  try {
    page.setDefaultTimeout(20_000);
    const marked = async () => (await page.title()).startsWith("● ");
    const until = async (ok: () => Promise<boolean> | boolean, what: string) => {
      for (let i = 0; i < 120 && !(await ok()); i++) await page.waitForTimeout(100);
      assert.ok(await ok(), what);
    };
    const layers = page.locator('[aria-label="Layers"] > .item-row');
    const ellipses = page.locator(".icon-stage ellipse");
    /** Where the line is, of the drawing's height. */
    const at = async () => (await page.locator(".icon-stage polyline").getAttribute("points"))!.split(" ")[0]!;
    const draw = async (x: number) => {
      const n = await ellipses.count();
      const box = (await page.locator(".icon-stage").boundingBox())!;
      await page.getByRole("button", { name: "ellipse", exact: true }).first().click();
      await page.mouse.move(box.x + (box.width * x) / 100, box.y + box.height * 0.4);
      await page.mouse.down();
      await page.mouse.move(box.x + (box.width * (x + 20)) / 100, box.y + box.height * 0.6, { steps: 4 });
      await page.mouse.up();
      await page.getByRole("button", { name: "select", exact: true }).first().click();
      assert.equal(await ellipses.count(), n + 1);
      await page.waitForTimeout(400); // a step of its own
    };
    const undo = () => page.keyboard.press("ControlOrMeta+z");
    const redo = () => page.keyboard.press("ControlOrMeta+Shift+z");
    const save = async () => {
      await page.keyboard.press("ControlOrMeta+s");
      await until(async () => !(await marked()), "saved");
    };
    await page.getByRole("radio", { name: "Icon", exact: true }).waitFor({ timeout: 120_000 });
    await page.getByRole("radio", { name: "Icon", exact: true }).click();
    await layers.nth(1).waitFor();
    const old = await at();

    // two unsaved ellipses, and the line moved outside: nothing moves under them
    await draw(20);
    await draw(60);
    fs.writeFileSync(file, icon([plate, moved]));
    await page.waitForTimeout(3000);
    assert.equal(await at(), old, "nothing changes under an unsaved drawing");
    // one taken back, and saved: the file has the other one and their line
    await undo();
    await until(async () => (await ellipses.count()) === 1 && (await marked()), "one is left, unsaved");
    await save();
    await until(async () => (await at()) !== old, "their line shows");
    const theirs = await at();
    assert.equal(await ellipses.count(), 1);
    const both = read();
    assert.equal(both.replace(/ *Ellipse\(.*\),\n/, ""), icon([plate, moved]), both);

    // the other one again, taken back again: nothing is unsaved, and no step has touched their line
    await redo();
    await until(async () => (await ellipses.count()) === 2 && (await marked()), "again");
    assert.equal(await at(), theirs);
    // all of it taken back while the file changes: once nothing is unsaved the file shows, and a save writes nothing
    fs.writeFileSync(file, both.replace(moved, line));
    await page.waitForTimeout(2500);
    assert.equal(await at(), theirs);
    await undo();
    await until(async () => (await at()) === old && !(await marked()), "the file shows");
    await page.keyboard.press("ControlOrMeta+s");
    await page.waitForTimeout(700);
    assert.equal(read(), both.replace(moved, line));

    // nothing unsaved, and the line moved outside with a shape put before all: Ctrl Z takes back one's own alone
    await layers.filter({ hasText: "Ellipse" }).click();
    const picked = page.locator('[aria-label="Layers"] > .item-row[aria-selected="true"]');
    const words = await picked.innerText();
    const outside = both.replace(plate, `Polygon(points={{0,20},{20,-20},{-20,-20},{0,20}}),\n    ${plate}`);
    fs.writeFileSync(file, outside);
    await until(async () => (await layers.count()) === 4 && (await at()) === theirs, "the file shows by itself");
    assert.equal(await picked.innerText(), words, "what is picked is the same shape");
    await undo();
    await until(async () => (await ellipses.count()) === 0 && (await marked()), "one's own is taken back");
    assert.deepEqual([await layers.count(), await at()], [3, theirs], "and theirs stays");
    await save();
    assert.ok(!/Ellipse\(/.test(read()) && read().includes("Polygon(") && read().includes(moved), read());
    await redo();
    await until(async () => (await ellipses.count()) === 1, "again");
    await save();
    assert.equal(read(), outside, "to the byte");
  } finally {
    await close();
  }
});
