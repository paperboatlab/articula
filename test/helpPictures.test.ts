// The pictures of a library class's documentation in Help (articula#866), on the built page and server with OpenModelica:
// those the documentation names by modelica://, of a package in the open folder and of the Standard Library. Needs the
// built page (npm run build), the built server (npm run build:server), omc (paperboat's omc runtime) with the MSL and a
// Chrome or Chromium: set CHROME, or have one where Linux keeps it. Skipped without any of them.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { shot, skipServer, startApp, tempDir } from "./browser.ts";

const skip = skipServer("helpPictures.test.ts", { omc: true });

// one dot, 1 × 1
const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
  "base64",
);
const img = (name: string) => `<img src=\\"modelica://${name}\\"/>`;
const RIG = `within Lab;
model Rig
  Modelica.Electrical.Analog.Basic.Resistor r(R = 1) annotation(Placement(transformation(extent = {{-10, -10}, {10, 10}})));
  annotation(Documentation(info = "<html><p>The rig.</p>${img("Lab/Resources/rig.png")}${img("Lab/Resources/none.png")}${img("Lab/../secret.png")}</html>"));
end Rig;
`;

test("Help shows the pictures of a library class's documentation, from the library's folder only", {
  skip,
  timeout: 600_000,
}, async () => {
  const tmp = tempDir("articula-help-pictures-");
  const lab = path.join(tmp, "work", "Lab");
  fs.mkdirSync(path.join(lab, "Resources"), { recursive: true });
  fs.writeFileSync(path.join(lab, "package.mo"), "package Lab\nend Lab;\n");
  fs.writeFileSync(path.join(lab, "Rig.mo"), RIG);
  fs.writeFileSync(path.join(lab, "Resources", "rig.png"), PNG);
  fs.writeFileSync(path.join(tmp, "work", "secret.png"), PNG); // beside the library, not in it
  const { page, close } = await startApp(path.join(lab, "Rig.mo"), tmp);
  try {
    await page.locator('.react-flow__node[data-id="r"]').click({ timeout: 180_000 });
    await page.keyboard.press("F1");
    const help = page.getByRole("dialog", { name: "Help" });
    await help.waitFor();

    /** Opens `cls` in Help; each of its pictures' natural width, 0 for one that didn't load. */
    const widths = async (cls: string) => {
      await help.getByRole("searchbox", { name: "Search help" }).fill(cls);
      await help.getByRole("option").filter({ hasText: cls }).first().click();
      await help.locator(".help-page h2").getByText(cls, { exact: true }).waitFor();
      await page.waitForFunction(
        () => {
          const all = [...document.querySelectorAll<HTMLImageElement>(".help-html img")];
          return all.length > 0 && all.every((i) => i.complete);
        },
        null,
        { timeout: 60_000 },
      );
      return help.locator(".help-html img").evaluateAll((all) => all.map((i) => (i as HTMLImageElement).naturalWidth));
    };

    assert.deepEqual(await widths("Lab.Rig"), [1, 0, 0]);
    await shot(page, "help-pictures-package");
    const overview = await widths("Modelica.UsersGuide.Overview");
    assert.ok(overview.length >= 10, `${overview.length} pictures`);
    assert.deepEqual(
      overview.filter((w) => !w),
      [],
      "every picture of the Standard Library's overview",
    );
    await shot(page, "help-pictures-msl");
  } finally {
    await close();
  }
});
