// Duplicate's copy of a Library class that names, by short names, what its package inherits, its package's constants
// and a derivative: each loads and passes its check (articula#1001). Needs the built page, the built server, omc with
// the MSL and a Chrome or Chromium. Skipped without any of them.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { duplicateText } from "../src/library/duplicate.ts";
import { omcFrom, opFrom, skipServer, startApp, tempDir } from "./browser.ts";

const skip = skipServer("duplicateNames.test.ts", { omc: true });

// the class, and for one that isn't checked by itself the model that uses the copy
const CASES: [string, ((copy: string) => string)?][] = [
  ["Modelica.Media.Interfaces.PartialMedium.dynamicViscosity"], // DynamicViscosity, through `extends`
  ["Modelica.Media.Interfaces.PartialMedium.MassFlowRate", (copy) => `  ${copy} m;\n`], // the constant mediumName
  ["Modelica.Blocks.Interfaces.Adaptors.Functions.state1"], // annotation(derivative = state1der1)
  ["Modelica.Media.IdealGases.Common.SingleGasNasa.T_h"], // a function inside declares `data`, a constant of the package
  ["Modelica.Blocks.Types.ExternalCombiTable1D"], // constructor and destructor name the class itself (#1002)
];

test("The copy of a class that names its package's members by short names passes its check (#1001)", {
  skip,
  timeout: 600_000,
}, async () => {
  const tmp = tempDir("articula-duplicate-names-");
  const work = path.join(tmp, "work");
  fs.mkdirSync(work);
  fs.writeFileSync(path.join(work, "Start.mo"), "model Start\nend Start;\n");
  const { page, port, close } = await startApp(path.join(work, "Start.mo"), tmp);
  try {
    page.setDefaultTimeout(180_000);
    await page.getByRole("main", { name: "Start" }).waitFor();
    const op = opFrom(page, port);
    const omc = omcFrom(page, port);
    for (const [cls, uses] of CASES) {
      const short = cls.slice(cls.lastIndexOf(".") + 1);
      const file = path.join(work, `My${short}.mo`);
      const written = await duplicateText({ call: omc } as never, cls, `My${short}`);
      fs.writeFileSync(file, `${written}\n`);
      await omc(`loadFile(${JSON.stringify(file)})`);
      let checked = `My${short}`;
      if (uses) {
        checked = `Use${short}`;
        const user = path.join(work, `${checked}.mo`);
        fs.writeFileSync(user, `model ${checked}\n${uses(`My${short}`)}end ${checked};\n`);
        await omc(`loadFile(${JSON.stringify(user)})`);
      }
      // A copy of an external object class lives in the project folder, so checkModel is held until allowed.
      const code = await op<{ held: boolean; key: string }>("code", {});
      if (code.held) await op("allow_code", { key: code.key });
      const reply = await omc(`checkModel(${checked})`);
      assert.match(reply, /completed successfully/, `${cls}:\n${written}${await omc("getErrorString()")}`);
    }
  } finally {
    await close();
  }
});
