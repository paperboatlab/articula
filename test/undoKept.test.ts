// End to end in a browser (articula#214): each file's class keeps its own undo on the diagram while another file shows, two
// classes of one name too, and it comes back with the file, and with a move taken back. The new file of a Save as has it;
// a class moved into a package has another name and starts anew, and so does a file back from the trash. Needs the built page (npm run build), the built server (npm run build:server), omc
// (paperboat's omc runtime) and a Chrome or Chromium; skipped without.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { omcFrom, skipServer, startApp, tempDir } from "./browser.ts";

const skip = skipServer("undoKept.test.ts", { omc: true });

const tank = (name: string, k: number) => `within ;
model ${name} "by hand"
  parameter Real level(unit="m") = ${k}.50 "as measured";
  Modelica.Blocks.Math.Gain g(k=${k})  annotation (Placement(transformation(extent={{-10,-10},{10,10}})));
end ${name};
`;

test("each file's diagram keeps its undo while another shows (#214)", { skip, timeout: 300_000 }, async () => {
  const tmp = tempDir("articula-kept-");
  const work = path.join(tmp, "work");
  const files = {
    "Tank.mo": tank("Tank", 1),
    "Pump.mo": tank("Pump", 2),
    "old/Tank.mo": tank("Tank", 3),
    "Dest/package.mo": "within ;\npackage Dest\nend Dest;\n",
  };
  for (const [name, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(work, name)), { recursive: true });
    fs.writeFileSync(path.join(work, name), text);
  }
  const { page, port, close } = await startApp(path.join(work, "Tank.mo"), tmp);
  try {
    const omc = omcFrom(page, port);
    const row = (name: string) => page.locator(`.file-row[data-path$="/work/${name}"]`);
    const gain = page.locator('.react-flow__node[data-id="g"]');
    const tab = page.locator('.editor-tabs [role="tab"][aria-selected="true"]');
    /** The model that shows, by its tab, the gain drawn on its part and the window's title. omc has it before that: a key
     *  pressed then is for the model before (two of them are a Tank in a Tank.mo). */
    const shows = async (cls: string, k: string, title: string) => {
      const right = `${cls} ${k} ${title} · Articula`;
      const is = async () => {
        const drawn = /k=([\d.]+)/.exec((await gain.allTextContents()).join());
        return `${(await tab.allInnerTexts()).join().split("\n").at(-1)} ${drawn?.[1]} ${await page.title()}`;
      };
      for (let i = 0; i < 120 && (await is()) !== right; i++) await page.waitForTimeout(250);
      assert.equal(await is(), right);
      assert.equal((await omc(`getComponentModifierValue(${cls}, g.k)`)).replace(/"/g, ""), k);
      await page.waitForTimeout(700); // the canvas settles into one step
    };
    const open = async (name: string, cls: string, k: string) => {
      await row(name).click();
      await shows(cls, k, path.basename(name));
    };
    const set = async (cls: string, k: string) => {
      await gain.click();
      await page.getByRole("dialog", { name: "g parameters" }).getByLabel("g.k", { exact: true }).fill(k);
      await page.keyboard.press("Enter");
      await page.keyboard.press("Escape");
      await shows(cls, k, `● ${cls}.mo`);
    };
    const press = async (key: "z" | "Shift+z") => {
      await page.locator(".canvas").focus(); // else it is the undo of Files, where a file was chosen last
      await page.keyboard.press(`ControlOrMeta+${key}`);
    };

    await gain.waitFor({ timeout: 120_000 });
    await shows("Tank", "1", "Tank.mo");
    await set("Tank", "7");
    await set("Tank", "8");
    await open("Pump.mo", "Pump", "2");
    await press("z"); // nothing of the other file's
    await page.waitForTimeout(1000);
    await shows("Pump", "2", "Pump.mo");
    await set("Pump", "9");

    // back: both steps are there, and the one taken back stays taken back over another visit
    await open("Tank.mo", "Tank", "8");
    await press("z");
    await shows("Tank", "7", "● Tank.mo");
    await open("Pump.mo", "Pump", "9");
    await press("z");
    await shows("Pump", "2", "● Pump.mo");
    await open("Tank.mo", "Tank", "7");
    await press("Shift+z");
    await shows("Tank", "8", "● Tank.mo");

    // another file with a class of the same name has a history of its own
    if (!(await row("old/Tank.mo").isVisible())) await row("old").click();
    await open("old/Tank.mo", "Tank", "3");
    await press("z");
    await page.waitForTimeout(1000);
    await shows("Tank", "3", "Tank.mo");
    assert.equal(fs.readFileSync(path.join(work, "old/Tank.mo"), "utf8"), files["old/Tank.mo"]);

    // and the first one still goes back all the way: a unit is there, as omc's own calls would not leave it
    await open("Tank.mo", "Tank", "8");
    await press("z");
    await shows("Tank", "7", "● Tank.mo");
    await press("z");
    await shows("Tank", "1", "● Tank.mo");
    assert.match(await omc("list(Tank)"), /level\(unit = .*m.*\) = 1\.50/);

    // moved into a package it is another class, with none; the move taken back brings it back
    await open("Pump.mo", "Pump", "2");
    await row("Pump.mo").dragTo(row("Dest"));
    const back = page.locator(".toast", { hasText: "Done: move of Pump" }).getByRole("button", { name: "Undo" });
    await back.waitFor(); // its tab has the new name before it is moved
    await shows("Dest.Pump", "2", "Pump.mo");
    await press("Shift+z");
    await page.waitForTimeout(1000);
    await shows("Dest.Pump", "2", "Pump.mo");
    await back.click();
    await page.locator(".toast", { hasText: "Undone: move of Pump" }).waitFor({ timeout: 60_000 });
    await open("Pump.mo", "Pump", "2");
    await press("Shift+z");
    await shows("Pump", "9", "● Pump.mo");

    // the new file of a Save as has it
    await page.evaluate(
      (to) => {
        const none = async () => null;
        const shell = { pickSave: async () => to, pickFile: none, pickFolder: none, reveal() {} };
        Object.assign(window, { paperboatShell: shell });
      },
      path.join(work, "Other.mo"),
    );
    await page.keyboard.press("ControlOrMeta+Shift+S");
    await shows("Pump", "9", "Other.mo");
    await press("z");
    await shows("Pump", "2", "● Other.mo");

    // one from the trash has none, though it had two steps to redo
    await open("Tank.mo", "Tank", "1");
    await row("Tank.mo").press("Delete");
    await row("Tank.mo").waitFor({ state: "detached", timeout: 60_000 });
    await row("Other.mo").focus();
    await page.keyboard.press("ControlOrMeta+z");
    await row("Tank.mo").waitFor({ timeout: 60_000 });
    await open("Tank.mo", "Tank", "1");
    await press("Shift+z");
    await page.waitForTimeout(1000);
    await shows("Tank", "1", "Tank.mo");
  } finally {
    await close();
  }
});
