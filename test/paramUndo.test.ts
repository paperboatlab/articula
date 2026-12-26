// End to end in a browser (articula#583): Ctrl Z and Ctrl Shift Z take back and make again what Variables does to the
// model's own parameters: a value, a new one, a name, one removed, one made private. The declarations are written by
// hand, and an undo leaves no trace in the file. Needs the built page (npm run build), the built server (npm run
// build:server), omc (paperboat's omc runtime) and a Chrome or Chromium; skipped without.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { omcFrom, openVariable, skipServer, startApp, tempDir, tickInExport } from "./browser.ts";

const skip = skipServer("paramUndo.test.ts", { omc: true });

const TANK = `within ;
model Tank "by hand"
  // as it was measured
  final parameter Modelica.Units.SI.Resistance R(min=0) = 1.50e3 "r"   annotation (Dialog(group="x"));
  parameter Real k=1.50,  j = 2 "both";
  parameter Real free(unit="m") "no value";
  Modelica.Blocks.Math.Gain g(k=j*2) annotation (Placement(transformation(extent={{-10,-10},{10,10}})));
  Real x;
equation
  x = k*time; // it follows
end Tank;
`;

test("undo and redo of the model's own parameters: set, added, renamed, removed and made private (#583)", {
  skip,
  timeout: 300_000,
}, async () => {
  const tmp = tempDir("articula-param-");
  const file = path.join(tmp, "work", "Tank.mo");
  fs.mkdirSync(path.dirname(file));
  fs.writeFileSync(file, TANK);
  const { page, port, close } = await startApp(file, tmp);
  try {
    const omc = omcFrom(page, port);
    const text = () => omc("list(Tank)");
    await page.locator('.react-flow__node[data-id="g"]').waitFor({ timeout: 120_000 });
    await page.keyboard.press("Alt+v");
    const type = async (label: string, words: string) => {
      await openVariable(page, label.replace(/^(Value|Name) of /, ""));
      await page.getByLabel(label, { exact: true }).fill(words);
      await page.keyboard.press("Enter");
    };
    await openVariable(page, "k");
    await page.waitForTimeout(1000); // the first layout settles
    /** What Variables says, open rows or not. */
    const shown = async () => (await page.locator(".modelvars .var-row-head").allTextContents()).join("|");
    type State = { text: string; shows: string };
    const state = async (): Promise<State> => ({ text: await text(), shows: await shown() });
    /** Waits until omc has `right`, and the page shows it. */
    const until = async (what: string, right: (now: State) => boolean) => {
      let now = await state();
      for (let i = 0; i < 60 && !right(now); i++) {
        await page.waitForTimeout(250);
        now = await state();
      }
      assert.ok(right(now), `${what}: ${now.text}\n${now.shows}`);
      await page.waitForTimeout(700); // the canvas settles into one undo step
      return state();
    };
    const is = (then: State) => (now: State) => now.text === then.text && now.shows === then.shows;
    /** Makes the edits one after the other, takes all back, makes all again, and takes them back once more. */
    const edits = async (...all: [what: string, act: () => Promise<void>, made: RegExp][]) => {
      const states = [await state()];
      for (const [what, act, made] of all) {
        const { shows } = states.at(-1)!;
        await act();
        states.push(await until(what, (now) => made.test(now.text) && now.shows !== shows));
      }
      const back = async () => {
        for (let i = all.length - 1; i >= 0; i--) {
          await page.keyboard.press("ControlOrMeta+z");
          await until(`undo of ${all[i]![0]}`, is(states[i]!));
        }
        assert.equal(await page.title(), "Tank.mo · Articula", "nothing is unsaved");
      };
      await back();
      for (const [i, [what]] of all.entries()) {
        await page.keyboard.press("ControlOrMeta+Shift+z");
        await until(`redo of ${what}`, is(states[i + 1]!));
      }
      await back();
    };
    await edits(
      ["set", () => type("Value of k", "6.5"), /k = 6\.5, j = 2/],
      ["set where none was", () => type("Value of free", "3"), /free\(unit = .*\) = 3 /],
      ["added", () => page.getByRole("button", { name: "+ variable" }).click(), /parameter Real var1 = 0/],
      ["renamed", () => type("Name of j", "gain"), /^(?!.*\bj\b).*g\(k = gain\*2\)/s],
      [
        "removed",
        async () => {
          await openVariable(page, "free");
          await page.getByRole("button", { name: "Remove free" }).click();
        },
        /^(?!.*\bfree\b)/s,
      ],
    );
    // made private in Export station, which saves what it writes; Ctrl Z takes it back as it does a value
    for (const [name, made] of [
      ["R", /protected\s+final parameter Modelica\.Units\.SI\.Resistance R/],
      ["k", /parameter Real j = 2 .*protected.*parameter Real k = 1\.50;/s],
    ] as const) {
      const before = await state();
      await tickInExport(page, name, () => until(`${name} made private`, (now) => made.test(now.text)));
      const after = await state();
      await page.keyboard.press("ControlOrMeta+z");
      await until(`undo of ${name} made private`, is(before));
      await page.keyboard.press("ControlOrMeta+Shift+z");
      await until(`redo of ${name} made private`, is(after));
      await page.keyboard.press("ControlOrMeta+z");
      await until(`undo of ${name} made private, again`, is(before));
    }
    // what a save writes then is what was there
    const save = async () => {
      await page.keyboard.press("ControlOrMeta+s");
      await page.waitForTimeout(1000);
      return fs.readFileSync(file, "utf8");
    };
    assert.equal(await save(), TANK);
    // a new name is in the equations too, and in the file there is nothing else new (#592)
    await type("Name of k", "rate");
    await until("renamed", (now) => /parameter Real rate = 1\.50, j = 2 .*x = rate\*time;/s.test(now.text));
    const renamed = TANK.replace("Real k=1.50", "Real rate=1.50").replace("x = k*time", "x = rate*time");
    assert.equal(await save(), renamed);
    await type("Name of rate", "k");
    await until("renamed back", (now) => /Real k = 1\.50/.test(now.text));
    assert.equal(await save(), TANK);
    // and with one made private, no more than that (#591)
    await tickInExport(page, "k", () => until("made private", (now) => /protected\s+parameter Real k/.test(now.text)));
    assert.equal(
      fs.readFileSync(file, "utf8"),
      TANK.replace("k=1.50,  j", "j").replace("equation", "protected\n  parameter Real k=1.50;\nequation"),
    );
  } finally {
    await close();
  }
});
