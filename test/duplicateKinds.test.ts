// Duplicate on a class written on one line, which no `end` closes (articula#990): a file is written, and it is a class
// that OpenModelica checks. Needs the built page and server, omc and Chrome.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { omcFrom, shot, skipServer, startApp, tempDir } from "./browser.ts";

const skip = skipServer("duplicateKinds.test.ts", { omc: true });

/** A kind, one of its classes in the Library, and a model that uses the copy `n`. */
const CASES: [kind: string, cls: string, uses: (n: string) => string][] = [
  ["type", "Modelica.Units.SI.Angle", (n) => `  ${n} v;\n`],
  // its literal `Cv` is also a package that Fluid imports
  ["enumeration", "Modelica.Fluid.Types.CvTypes", (n) => `  ${n} v;\n`],
  ["signal connector", "Modelica.Blocks.Interfaces.RealInput", (n) => `  ${n} p;\n`],
  ["operator record", "Modelica.Units.SI.ComplexCurrent", (n) => `  ${n} a = ${n}(1, 2);\n  ${n} b = a + a;\n`],
];

test("Duplicate of a type, an enumeration, a signal connector and an operator record writes each (#990)", {
  skip,
  timeout: 600_000,
}, async () => {
  const tmp = tempDir("articula-duplicate-kinds-");
  const work = path.join(tmp, "work");
  fs.mkdirSync(work);
  fs.writeFileSync(path.join(work, "Start.mo"), "model Start\nend Start;\n");
  const { page, port, close } = await startApp(path.join(work, "Start.mo"), tmp);
  try {
    page.setDefaultTimeout(180_000);
    const omc = omcFrom(page, port);
    await page.getByRole("main", { name: "Start" }).waitFor();
    for (const [kind, cls, uses] of CASES) {
      const short = cls.slice(cls.lastIndexOf(".") + 1);
      await page.getByRole("tab", { name: "Library" }).click();
      await page.getByLabel("Search components").fill(cls.slice("Modelica.".length));
      // the Library is still coming in after the start, and a menu opened just then may go again: opened once more then
      const item = page.getByRole("menuitem", { name: "Duplicate into the workspace…" });
      for (let tries = 1; ; tries++) {
        await page.locator(`.library-card[data-f1-class="${cls}"]`).click({ button: "right" });
        const pressed = await item.click({ timeout: 5_000 }).then(
          () => true,
          () => false,
        );
        if (pressed) break;
        assert.ok(tries < 5, `${kind}: no menu on ${cls}`);
      }
      const dialog = page.getByRole("dialog", { name: `Duplicate ${short}` });
      // the text as it is written, with no `end` that it hasn't
      const preview = dialog.getByLabel("The class it writes");
      await preview.filter({ hasText: `My${short} = ` }).waitFor();
      assert.doesNotMatch((await preview.textContent()) ?? "", new RegExp(`end My${short}`), kind);
      // another name is in the preview's text at once, and the first one again
      await dialog.getByLabel("Name").fill("Other");
      await preview.filter({ hasText: "Other = " }).waitFor();
      await dialog.getByLabel("Name").fill(`My${short}`);
      await preview.filter({ hasText: `My${short} = ` }).waitFor();
      await shot(page, `library-duplicate-${kind.replaceAll(" ", "-")}`);
      await dialog.getByRole("button", { name: "Duplicate", exact: true }).click();
      await dialog.waitFor({ state: "detached" });
      await page.getByRole("tab", { name: new RegExp(`My${short}`), selected: true }).waitFor();

      const file = path.join(work, `My${short}.mo`);
      await omc(`loadFile(${JSON.stringify(file)})`);
      const user = path.join(work, `Use${short}.mo`);
      fs.writeFileSync(user, `model Use${short}\n${uses(`My${short}`)}end Use${short};\n`);
      await omc(`loadFile(${JSON.stringify(user)})`);
      const reply = await omc(`checkModel(Use${short})`);
      const written = fs.readFileSync(file, "utf8");
      assert.match(reply, /completed successfully/, `${kind}:\n${written}${await omc("getErrorString()")}`);
    }
  } finally {
    await close();
  }
});
