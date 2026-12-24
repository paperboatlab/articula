// End to end in a browser (articula#533): a part dragged, turned and flipped on the diagram keeps its size, its place on
// the icon and the rest of its annotation; an undo and a redo go back and forth between the same texts; and the file's
// own text, written by hand, stays as it is outside that Placement. For a part with a size of its own, a connector with
// an iconTransformation, a part with its Placement after constrainedby (#539), and one with none. Needs the built page
// (npm run build), the built server (npm run build:server), omc (paperboat's omc runtime) and a Chrome or Chromium;
// skipped without.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import type { Locator, Page } from "playwright-core";
import { skipServer, startApp, tempDir } from "./browser.ts";

const skip = skipServer("moveKeeps.test.ts", { omc: true });

const RIG = `within ;
// a rig written by hand
model Rig "two in one"
  Modelica.Blocks.Math.Gain big(k=2)   annotation (Dialog(group="x"), Placement(visible=true, transformation(extent={{-60,-20},{-20,20}})));  // its own size
  Modelica.Blocks.Interfaces.RealInput u annotation (Placement(transformation(extent={{-140,-20},{-100,20}}),
        iconTransformation(origin={0,100}, extent={{-20,-20},{20,20}}, rotation=270), iconVisible=true));
  replaceable Modelica.Blocks.Math.Gain swap(k=4) constrainedby Modelica.Blocks.Interfaces.SISO "swap me"
    annotation (Placement(transformation(extent={{-60,-90},{-20,-50}})));
  Modelica.Blocks.Math.Gain bare(k=3), other(k=1.50) "both";  Real x1=1; // same line


equation
  /* a remark */
  connect(u,  big.u) annotation (Line(points={{-100,0},{-60,0}}));
end Rig;
`;

/** What each part's Placement says of the diagram: as written, dragged 50 to the right, turned clockwise, flipped. */
const STEPS = {
  big: [
    "transformation(extent={{-60,-20},{-20,20}})",
    "transformation(extent={{-10,-20},{30,20}})",
    "transformation(extent={{-20,-20},{20,20}}, origin = {10, 0}, rotation = 270.0)",
    "transformation(extent={{20,-20},{-20,20}}, origin = {10, 0}, rotation = 90.0)",
  ],
  u: [
    "transformation(extent={{-140,-20},{-100,20}})",
    "transformation(extent={{-90,-20},{-50,20}})",
    "transformation(extent={{-20,-20},{20,20}}, origin = {-70, 0}, rotation = 270.0)",
    "transformation(extent={{20,-20},{-20,20}}, origin = {-70, 0}, rotation = 90.0)",
  ],
  swap: [
    "transformation(extent={{-60,-90},{-20,-50}})",
    "transformation(extent={{-10,-90},{30,-50}})",
    "transformation(extent={{-20,-20},{20,20}}, origin = {10, -70}, rotation = 270.0)",
    "transformation(extent={{20,-20},{-20,20}}, origin = {10, -70}, rotation = 90.0)",
  ],
};

async function markOf(page: Page, on: boolean) {
  for (let i = 0; i < 80 && (await page.title()).startsWith("●") !== on; i++) await page.waitForTimeout(250);
  assert.equal((await page.title()).startsWith("●"), on, on ? "unsaved" : "saved");
}

async function dragRight(page: Page, node: Locator) {
  const zoom = await page
    .locator(".react-flow__viewport")
    .evaluate((e) => new DOMMatrix(getComputedStyle(e).transform).a);
  const box = (await node.boundingBox())!;
  const [x, y] = [box.x + box.width / 2, box.y + 8]; // no connector there
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + 110 * zoom, y, { steps: 8 }); // to the grid's 100, less what starts the drag
  await page.mouse.up();
}

for (const part of ["big", "u", "swap", "bare"] as const)
  test(`${part}: a move, a turn, a flip, their undo and redo change its place on the diagram and no other byte`, {
    skip,
    timeout: 300_000,
  }, async () => {
    const tmp = tempDir("articula-moves-");
    const file = path.join(tmp, "work", "Rig.mo");
    fs.mkdirSync(path.dirname(file));
    fs.writeFileSync(file, RIG);
    const { page, close } = await startApp(file, tmp);
    try {
      const node = page.locator(`.react-flow__node[data-id="${part}"]`);
      await node.waitFor({ timeout: 120_000 });
      await page.waitForTimeout(1500); // the first layout settles
      const marked = (on: boolean) => markOf(page, on);
      /** What the file says after `act` and a save. */
      const after = async (act: () => Promise<unknown>) => {
        await act();
        await marked(true);
        await page.waitForTimeout(1000); // the canvas settles into one undo step
        await page.keyboard.press("ControlOrMeta+s");
        await marked(false);
        return fs.readFileSync(file, "utf8");
      };
      const drag = () => dragRight(page, node);
      /** `key` pressed with the part chosen. */
      const press = async (key: string) => {
        await node.click({ position: { x: 16, y: 8 } });
        await page.keyboard.press(key);
      };
      const texts = [RIG];
      texts.push(await after(drag));
      texts.push(await after(() => press("r")));
      texts.push(await after(() => press("f")));

      if (part !== "bare") {
        for (const [i, says] of STEPS[part].entries())
          assert.equal(texts[i], RIG.replace(STEPS[part][0]!, says), `after step ${i}`);
      } else {
        // its place is where the canvas had put it; the other part of the statement gets none
        const placed =
          / annotation\(\n {4}Placement\(transformation\(origin = \{-?\d+, -?\d+\}, extent = \{\{(-?10), -10\}, \{(-?10), 10\}\}(?:, rotation = (\d+)\.0)?\)\)\)/;
        const seen = texts.slice(1).map((text) => {
          assert.equal(text.replace(placed, ""), RIG);
          return placed.exec(text)!.slice(1);
        });
        assert.deepEqual(seen, [
          ["-10", "10", undefined],
          ["-10", "10", "270"],
          ["10", "-10", "90"],
        ]);
      }
      for (const i of [2, 1, 0])
        assert.equal(await after(() => page.keyboard.press("ControlOrMeta+z")), texts[i], `undone to step ${i}`);
      for (const i of [1, 2, 3])
        assert.equal(await after(() => page.keyboard.press("ControlOrMeta+Shift+z")), texts[i], `redone to step ${i}`);
      // an undo back to what was saved, with no save between, takes the mark off
      await page.keyboard.press("ControlOrMeta+z");
      await marked(true);
      await page.waitForTimeout(1000);
      await page.keyboard.press("ControlOrMeta+Shift+z");
      await marked(false);
    } finally {
      await close();
    }
  });

test("undo of four turns, of one move among others and of a Delete puts each part back as it was written", {
  skip,
  timeout: 300_000,
}, async () => {
  const tmp = tempDir("articula-undoes-");
  const file = path.join(tmp, "work", "Rig.mo");
  fs.mkdirSync(path.dirname(file));
  fs.writeFileSync(file, RIG);
  const { page, close } = await startApp(file, tmp);
  try {
    const [big, u] = ["big", "u"].map((name) => page.locator(`.react-flow__node[data-id="${name}"]`));
    await big!.waitFor({ timeout: 120_000 });
    await page.waitForTimeout(1500); // the first layout settles
    /** One step of the history: `act`, once it has settled. */
    const step = async (act: () => Promise<unknown>) => {
      await act();
      await page.waitForTimeout(1500);
    };
    const press = (node: Locator, key: string) => async () => {
      await node.click({ position: { x: 16, y: 8 } });
      await page.keyboard.press(key);
    };
    const undo = () => page.keyboard.press("ControlOrMeta+z");
    // turned all the way round it stands where it began, written another way
    for (let i = 0; i < 4; i++) await step(press(big!, "r"));
    await markOf(page, true);
    for (let i = 0; i < 4; i++) await step(undo);
    await markOf(page, false);
    // the part whose move was undone keeps its own lines and blanks in the file
    await step(() => dragRight(page, big!));
    await step(() => dragRight(page, u!));
    await step(undo);
    await page.keyboard.press("ControlOrMeta+s");
    await markOf(page, false);
    const saved = fs.readFileSync(file, "utf8");
    assert.equal(saved, RIG.replace(STEPS.big[0]!, STEPS.big[1]!));
    // deleted and back: with `visible`, and with a place on the icon; the file has nothing new
    for (const node of [big!, u!]) {
      await step(press(node, "Delete"));
      await node.waitFor({ state: "detached" });
      await step(undo);
      await node.waitFor();
    }
    await markOf(page, false);
    await page.keyboard.press("ControlOrMeta+s");
    assert.equal(fs.readFileSync(file, "utf8"), saved);
  } finally {
    await close();
  }
});

// an array with a condition and a description, a replaceable part with a comment among its values and a constraint, one
// that a wire of its own colour joins; in a class that goes back to public
const KEPT = `within ;
// a rig written by hand
model Kept "deleted and back"
  parameter Boolean useA = true;
  // first
  Modelica.Blocks.Math.Gain a[3](k={1,2,3}) if useA "the first gains" annotation(Placement(
    transformation(extent={{-60,-20},{-20,20}})));
  /* under a,
       two lines */
  inner replaceable Modelica.Blocks.Math.Gain b(k=1.50 /* tuned */) constrainedby Modelica.Blocks.Interfaces.SISO "swap me"
    annotation (Dialog(group="x"), Placement(transformation(extent={{20,-20},{60,20}})));
protected
  parameter Real p = 2;
public
  Modelica.Blocks.Math.Gain c  annotation (Placement(transformation(extent={{80,-20},{120,20}}))); // the last
equation
  connect(b.y,  c.u) "a wire" annotation (Line(points={{62,0},{76,0}}, color={255,0,0}));
end Kept;
`;

test("undo of a Delete gives a part and its wire back as they were declared, and the file keeps its text (#538)", {
  skip,
  timeout: 300_000,
}, async () => {
  const tmp = tempDir("articula-kept-");
  const file = path.join(tmp, "work", "Kept.mo");
  fs.mkdirSync(path.dirname(file));
  fs.writeFileSync(file, KEPT);
  const { page, close } = await startApp(file, tmp);
  try {
    const node = (name: string) => page.locator(`.react-flow__node[data-id="${name}"]`);
    await node("c").waitFor({ timeout: 120_000 });
    await page.waitForTimeout(1500); // the first layout settles
    const wires = page.locator(".react-flow__edge");
    assert.equal(await wires.count(), 1);
    const press = async (part: string, key: string) => {
      await node(part).click({ position: { x: 16, y: 8 } });
      await page.keyboard.press(key);
    };
    for (const part of ["a", "b", "c"]) {
      await press(part, "Delete");
      await node(part).waitFor({ state: "detached" });
      await markOf(page, true);
      await page.waitForTimeout(1000); // the canvas settles into one undo step
      await page.keyboard.press("ControlOrMeta+z");
      await node(part).waitFor();
      await markOf(page, false); // the class is the one the file says
      assert.equal(await wires.count(), 1, `${part}'s wire`);
    }
    assert.equal(fs.readFileSync(file, "utf8"), KEPT);
    // saved without it, and undone after that: the declaration as it was, where it stood
    await press("a", "Delete");
    await markOf(page, true);
    await page.waitForTimeout(1000);
    await page.keyboard.press("ControlOrMeta+s");
    await markOf(page, false);
    const without = fs.readFileSync(file, "utf8");
    assert.doesNotMatch(without, /Gain a/);
    await page.keyboard.press("ControlOrMeta+z");
    await markOf(page, true);
    await page.waitForTimeout(1000);
    await page.keyboard.press("ControlOrMeta+s");
    await markOf(page, false);
    const a = `  // first
  Modelica.Blocks.Math.Gain a[3](k = {1, 2, 3}) if useA "the first gains" annotation(
    Placement(transformation(extent = {{-60, -20}, {-20, 20}})));
`;
    assert.equal(fs.readFileSync(file, "utf8").replace(a, "  // first\n"), without);
  } finally {
    await close();
  }
});

const THREE = `within ;
model Three "in one statement"
  Modelica.Blocks.Math.Gain a(k=2) annotation (Placement(transformation(extent={{-100,-20},{-60,20}}))),
      b(k=3.0)  annotation (Placement(transformation(extent={{-20,-20},{20,20}}))),   c annotation (Placement(
        transformation(extent={{60,-20},{100,20}}))); // three of them
equation
  connect(a.y, b.u);
  connect(b.y, c.u);
end Three;
`;

test("Delete of one part takes it out of a statement with several, and no other byte; its undo puts it back (#564)", {
  skip,
  timeout: 300_000,
}, async () => {
  const tmp = tempDir("articula-three-");
  const file = path.join(tmp, "work", "Three.mo");
  fs.mkdirSync(path.dirname(file));
  fs.writeFileSync(file, THREE);
  const { page, close } = await startApp(file, tmp);
  try {
    const node = (name: string) => page.locator(`.react-flow__node[data-id="${name}"]`);
    await node("c").waitFor({ timeout: 120_000 });
    await page.waitForTimeout(1500); // the first layout settles
    const wires = page.locator(".react-flow__edge");
    const remove = async (part: string) => {
      await node(part).click({ position: { x: 16, y: 8 } });
      await page.keyboard.press("Delete");
      await node(part).waitFor({ state: "detached" });
      await markOf(page, true);
      await page.waitForTimeout(1000); // the canvas settles into one undo step
    };
    const undo = async (part: string, unsaved: boolean) => {
      await page.keyboard.press("ControlOrMeta+z");
      await node(part).waitFor();
      await markOf(page, unsaved);
      await page.waitForTimeout(1000);
    };
    const saved = async () => {
      await page.keyboard.press("ControlOrMeta+s");
      await markOf(page, false);
      return fs.readFileSync(file, "utf8");
    };
    for (const part of ["a", "b", "c"]) {
      await remove(part);
      await undo(part, false); // the class is the one the file says
      assert.equal(await wires.count(), 2, `${part}'s wires`);
    }
    await remove("b");
    const b = "b(k=3.0)  annotation (Placement(transformation(extent={{-20,-20},{20,20}}))),   ";
    const without = THREE.replace(b, "").replace(/ {2}connect.*\n/g, "");
    assert.equal(await saved(), without);
    await undo("b", true);
    assert.equal(await wires.count(), 2);
    assert.equal(
      await saved(),
      THREE.replace(b, "b(k = 3.0) annotation(\n    Placement(transformation(extent = {{-20, -20}, {20, 20}}))), "),
    );
  } finally {
    await close();
  }
});

const SWITCHED = `within ;
model Switched "a wire that is there when it is closed"
  parameter Boolean closed=true;
  Modelica.Blocks.Sources.Constant one(k=1) annotation (Placement(transformation(extent={{-100,-20},{-60,20}})));
  Modelica.Blocks.Math.Gain a(k=2.0)  annotation (Placement(transformation(extent={{-20,-20},{20,20}})));
  Modelica.Blocks.Math.Gain b(k=3.0)  annotation (Placement(transformation(extent={{60,-20},{100,20}})));
equation
  connect(one.y,  a.u);
  if closed then
    connect(a.y, b.u);
  end if;
end Switched;
`;

test("a wire inside an `if` is deleted with the `if` it leaves empty, and with the part at its end (#565)", {
  skip,
  timeout: 300_000,
}, async () => {
  const tmp = tempDir("articula-switched-");
  const file = path.join(tmp, "work", "Switched.mo");
  fs.mkdirSync(path.dirname(file));
  fs.writeFileSync(file, SWITCHED);
  const { page, close } = await startApp(file, tmp);
  try {
    const node = (name: string) => page.locator(`.react-flow__node[data-id="${name}"]`);
    await node("b").waitFor({ timeout: 120_000 });
    await page.waitForTimeout(1500); // the first layout settles
    const wire = page.locator('.react-flow__edge[data-id="a.y|b.u"]');
    const without = SWITCHED.replace(/ {2}if closed[\s\S]*end if;\n/, "");
    /** The file after what is picked is deleted; then Ctrl Z, to the file's own class. */
    const deleted = async (pick: () => Promise<unknown>) => {
      await pick();
      await page.keyboard.press("Delete");
      await wire.waitFor({ state: "detached" });
      await markOf(page, true);
      await page.waitForTimeout(1000); // the canvas settles into one undo step
      await page.keyboard.press("ControlOrMeta+z");
      await wire.waitFor({ state: "attached" });
      await markOf(page, false);
      await page.waitForTimeout(1000);
      await page.keyboard.press("ControlOrMeta+Shift+z");
      await wire.waitFor({ state: "detached" });
      await markOf(page, true);
      await page.keyboard.press("ControlOrMeta+s");
      await markOf(page, false);
      return fs.readFileSync(file, "utf8");
    };
    const onWire = async () => {
      const [x, y] = await wire.locator("path.react-flow__edge-path").evaluate((path: SVGPathElement) => {
        const at = path.getPointAtLength(path.getTotalLength() / 2).matrixTransform(path.getScreenCTM()!);
        return [at.x, at.y] as const;
      });
      await page.mouse.click(x, y);
    };
    assert.equal(await deleted(onWire), without);
    await node("b").waitFor();
    await page.keyboard.press("ControlOrMeta+z");
    await wire.waitFor({ state: "attached" });
    await markOf(page, true);
    await page.waitForTimeout(1000);
    await page.keyboard.press("ControlOrMeta+s");
    await markOf(page, false);
    assert.equal(fs.readFileSync(file, "utf8"), SWITCHED);
    const part = await deleted(() => node("b").click({ position: { x: 16, y: 8 } }));
    assert.equal(part, without.replace(/ {2}Modelica\.Blocks\.Math\.Gain b.*\n/, ""));
  } finally {
    await close();
  }
});

test("a move in a class that goes back to public, with comments in it, changes its place and no other byte (#545)", {
  skip,
  timeout: 300_000,
}, async () => {
  const tmp = tempDir("articula-public-");
  const file = path.join(tmp, "work", "Kept.mo");
  fs.mkdirSync(path.dirname(file));
  fs.writeFileSync(file, KEPT);
  const { page, close } = await startApp(file, tmp);
  try {
    const node = page.locator('.react-flow__node[data-id="c"]');
    await node.waitFor({ timeout: 120_000 });
    await page.waitForTimeout(1500); // the first layout settles
    const undo = () => page.keyboard.press("ControlOrMeta+z");
    for (const act of [() => dragRight(page, node), undo, () => dragRight(page, node)]) {
      await act();
      await markOf(page, act !== undo); // the undo leaves the class as the file has it
      await page.waitForTimeout(1000); // the canvas settles into one undo step
    }
    await page.keyboard.press("ControlOrMeta+s");
    await markOf(page, false);
    assert.equal(fs.readFileSync(file, "utf8"), KEPT.replace("{{80,-20},{120,20}}", "{{130,-20},{170,20}}"));
    await undo();
    await markOf(page, true);
    await page.waitForTimeout(1000);
    await page.keyboard.press("ControlOrMeta+s");
    await markOf(page, false);
    assert.equal(fs.readFileSync(file, "utf8"), KEPT);
  } finally {
    await close();
  }
});

/** Half written, with a typo in the name of its base class: omc can't make an instance of it. */
const HALF = `model Half
  extends Modelica.Blocks.Icons.Blok;
  parameter Boolean on = true;
  Modelica.Blocks.Math.Gain c(k = 1) annotation(Placement(transformation(extent={{-80,-10},{-60,10}}))), d(k = 2) annotation(Placement(transformation(extent={{60,-10},{80,10}})));
  Modelica.Blocks.Math.Gain f if on annotation(Placement(transformation(extent={{60,-60},{80,-40}})));
end Half;
`;

test("in a half-written model, the parts of one statement stand at their own places, and a move and its undo keep them (#575)", {
  skip,
  timeout: 300_000,
}, async () => {
  const tmp = tempDir("articula-half-");
  const file = path.join(tmp, "work", "Half.mo");
  fs.mkdirSync(path.dirname(file));
  fs.writeFileSync(file, HALF);
  const { page, close } = await startApp(file, tmp);
  try {
    const node = (id: string) => page.locator(`.react-flow__node[data-id="${id}"]`);
    await node("c").waitFor({ timeout: 120_000 });
    await page.waitForTimeout(1500); // the first layout settles
    const left = async (id: string) => (await node(id).boundingBox())!.x;
    assert.ok((await left("c")) < (await left("d")), "c is on the left");
    assert.deepEqual(
      await Promise.all(
        ["c", "d", "f"].map((id) =>
          node(id)
            .getByText(/^(if|off:)/)
            .allInnerTexts(),
        ),
      ),
      [[], [], ["if on"]],
    );
    await dragRight(page, node("c"));
    await markOf(page, true);
    await page.waitForTimeout(1000); // the canvas settles into one undo step
    await page.keyboard.press("ControlOrMeta+s");
    await markOf(page, false);
    assert.equal(fs.readFileSync(file, "utf8"), HALF.replace("{{-80,-10},{-60,10}}", "{{-30,-10},{-10,10}}"));
    await page.keyboard.press("ControlOrMeta+z");
    await markOf(page, true);
    await page.waitForTimeout(1000);
    await page.keyboard.press("ControlOrMeta+s");
    await markOf(page, false);
    assert.equal(fs.readFileSync(file, "utf8"), HALF);
  } finally {
    await close();
  }
});

test("undo of a move keeps a size that was typed in the text after it (#540)", { skip, timeout: 300_000 }, async () => {
  const tmp = tempDir("articula-sized-");
  const file = path.join(tmp, "work", "Rig.mo");
  fs.mkdirSync(path.dirname(file));
  fs.writeFileSync(file, RIG);
  const { page, close } = await startApp(file, tmp);
  try {
    const big = page.locator('.react-flow__node[data-id="big"]');
    await big.waitFor({ timeout: 120_000 });
    await page.waitForTimeout(1500); // the first layout settles
    await dragRight(page, big);
    await markOf(page, true);
    await page.waitForTimeout(1000); // the canvas settles into one undo step
    await page.keyboard.press("ControlOrMeta+s");
    await markOf(page, false);
    // twice the size, about the same middle
    const typed = RIG.replace("{{-60,-20},{-20,20}}", "{{-30,-40},{50,40}}");
    await page.getByRole("radio", { name: "Text" }).click();
    const editor = page.locator(".stage-text .cm-content");
    await editor.getByText("model Rig").waitFor();
    await editor.click();
    await page.keyboard.press("ControlOrMeta+a");
    await page.keyboard.insertText(typed);
    await markOf(page, true);
    await page.keyboard.press("ControlOrMeta+s");
    await markOf(page, false);
    assert.equal(fs.readFileSync(file, "utf8"), typed);
    await page.getByRole("radio", { name: "Diagram" }).click();
    await big.waitFor();
    await page.keyboard.press("ControlOrMeta+z");
    await markOf(page, true);
    await page.waitForTimeout(1000);
    await page.keyboard.press("ControlOrMeta+s");
    await markOf(page, false);
    assert.equal(fs.readFileSync(file, "utf8"), typed.replace("{{-30,-40},{50,40}}", "{{-80,-40},{0,40}}"));
  } finally {
    await close();
  }
});
