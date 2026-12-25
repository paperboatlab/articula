import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { duplicateText } from "../src/library/duplicate.ts";
import { atom, list, parseValue } from "@paperboatlab/ui/modelica";
import { omcFrom, opFrom, shot, skipServer, startApp, tempDir } from "./browser.ts";

const skip = skipServer("library.test.ts", { omc: true });

const counts = (reply: string) => /has (\d+) equation\(s\) and (\d+) variable/.exec(reply)?.slice(1).join("/");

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
  const tmp = tempDir("articula-library-");
  const work = path.join(tmp, "work");
  fs.mkdirSync(work);
  fs.writeFileSync(path.join(work, "Pendulum.mo"), MODEL);
  fs.writeFileSync(
    path.join(work, "Other.mo"),
    `model Other\n  Modelica.Electrical.Analog.Basic.Resistor R1(R = 5) ${at(0)};\nend Other;\n`,
  );
  const { page, port, close } = await startApp(path.join(work, "Pendulum.mo"), tmp);
  try {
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

    // two more, each with its toast: Remove takes back its own part, not the last one's only (#630)
    const node = (name: string) => page.locator(`.react-flow__node[data-id="${name}"]`);
    const second = page.locator(".toast", { hasText: "R2 added to Pendulum" });
    await page.getByRole("tab", { name: "Library" }).click();
    await card.dblclick();
    await node("R1").waitFor();
    await card.dblclick();
    await second.waitFor({ timeout: 30_000 });
    await toast.getByRole("button", { name: "Remove" }).click();
    await node("R1").waitFor({ state: "detached", timeout: 30_000 });
    assert.equal(await node("R2").count(), 1, "R2 stays");
    await second.getByRole("button", { name: "Remove" }).click();
    await node("R2").waitFor({ state: "detached", timeout: 30_000 });
    // a part taken back by Ctrl Z takes its toast along: the next part may have its name
    await card.dblclick();
    await toast.waitFor({ timeout: 30_000 });
    await node("R1").waitFor();
    await page.locator(".canvas").focus();
    await page.keyboard.press("ControlOrMeta+z");
    await node("R1").waitFor({ state: "detached", timeout: 30_000 });
    await toast.waitFor({ state: "detached", timeout: 3000 });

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
    const omc = omcFrom(page, port);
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
    await close();
  }
});

// omc builds neither on its own (an array's modifier without `each`): the dialog said "omc answer ended early"
test("Duplicate of a record omc can't build on its own: the copy is written and opens (#504)", {
  skip,
  timeout: 900_000,
}, async () => {
  const tmp = tempDir("articula-duplicate-record-");
  const work = path.join(tmp, "work");
  fs.mkdirSync(work);
  fs.writeFileSync(path.join(work, "Start.mo"), "model Start\nend Start;\n");
  const { page, close } = await startApp(path.join(work, "Start.mo"), tmp);
  try {
    for (const name of ["ThermoBaseVars", "ThermoProperties"]) {
      await page.getByRole("tab", { name: "Library" }).click();
      await page.getByLabel("Search components").fill(name);
      const card = page
        .locator(".library-card")
        .filter({ has: page.locator(`b.card-name:text-is("${name}")`) })
        .first();
      await card.click({ button: "right", timeout: 180_000 });
      await page.getByRole("menuitem", { name: "Duplicate into the workspace…" }).click();
      const dup = page.getByRole("dialog", { name: `Duplicate ${name}` });
      await dup.getByRole("button", { name: "Duplicate", exact: true }).click({ timeout: 60_000 });
      await dup.waitFor({ state: "detached", timeout: 60_000 });
      const copy = fs.readFileSync(path.join(work, `My${name}.mo`), "utf8");
      assert.match(copy, new RegExp(`^record My${name}\\b[\\s\\S]*end My${name};\\n$`));
      assert.match(copy, /Modelica\.Units\.SI\./, "SI, an import of Media's, made full");
      await page.getByRole("tab", { name: new RegExp(`My${name}`) }).waitFor({ timeout: 60_000 });
      assert.equal(await page.getByText("omc answer").count(), 0, "no error");
    }
  } finally {
    await close();
  }
});

// Both import a class under a short name (import L = …Logic; import Medium = …), and RAM writes the literal L.'L'
const IMPORTING = ["Modelica.Electrical.Digital.Examples.RAM", "Modelica.Media.Examples.ReferenceAir.Inverse_sh_T"];

test("Duplicate of a Digital and a Media example that import under a short name: each copy opens, checks and simulates", {
  skip,
  timeout: 900_000,
}, async () => {
  const tmp = tempDir("articula-duplicate-");
  const work = path.join(tmp, "work");
  fs.mkdirSync(work);
  fs.writeFileSync(path.join(work, "Start.mo"), "model Start\nend Start;\n");
  const { page, port, close } = await startApp(path.join(work, "Start.mo"), tmp);
  try {
    const omc = omcFrom(page, port);
    const op = opFrom(page, port);
    await omc("loadModel(Modelica)");
    for (const cls of IMPORTING) {
      // what the dialog's Duplicate does: the text, written as a class of the workspace, then opened
      const name = `My${cls.slice(cls.lastIndexOf(".") + 1)}`;
      const file = path.join(work, `${name}.mo`);
      const content = await duplicateText({ call: omc } as never, cls, name);
      await op("create_class", { file, name, kind: "model", within: "", content });
      await op("open", { file });
      const checked = await op<{ reply: string }>("check_model", { model: name });
      assert.match(checked.reply, /completed successfully/, cls);
      assert.equal(counts(checked.reply), counts(await omc(`checkModel(${cls})`)), `${cls}: as the original`);
      const [start, stop, tolerance] = list(parseValue(await omc(`getSimulationOptions(${name})`))).map((v) =>
        Number(atom(v)),
      );
      const run = await op<{ t: number[]; failure?: unknown }>("simulate", { model: name, start, stop, tolerance });
      assert.equal(run.failure, undefined, cls);
      assert.equal(run.t.at(-1), stop, `${cls}: the run reaches its stop time`);
    }
  } finally {
    await close();
  }
});
