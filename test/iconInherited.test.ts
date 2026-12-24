// End to end in a browser: the Icon view of a class that extends another shows the shapes of both. A change to one of the
// inherited ones is written in the class, over the inherited one, and the icon goes on being saved. Needs the built page
// (npm run build), the built server (npm run build:server), omc (paperboat's omc runtime) and a Chrome or Chromium;
// skipped without.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { skipServer, startApp, tempDir } from "./browser.ts";

const skip = skipServer("iconInherited.test.ts", { omc: true });

const BASE = `model Base "What both show"
  annotation(Icon(graphics={
    Rectangle(extent={{-80,80},{80,-80}}, lineColor={0,0,0}),
    Line(points={{-50,0},{50,0}}, color={0,0,0})}));
end Base;
`;
const PART = `model Part "by hand"
  extends Base;
  parameter Real k=1; // kept as written
  annotation(Icon(graphics={Ellipse(extent={{-20,20},{20,-20}}, lineColor={0,0,0})}));
end Part;
`;

test("an inherited shape is changed and saved, and the class's own after it", { skip, timeout: 180_000 }, async () => {
  const tmp = tempDir("articula-inherited-");
  const work = path.join(tmp, "work");
  fs.mkdirSync(work);
  fs.writeFileSync(path.join(work, "Base.mo"), BASE);
  const file = path.join(work, "Part.mo");
  fs.writeFileSync(file, PART);
  const disk = () => fs.readFileSync(file, "utf8");
  const { page, close } = await startApp(work, tmp);
  try {
    page.setDefaultTimeout(30_000);
    await page.locator('.file-row[data-path$="/Base.mo"]').dblclick({ timeout: 90_000 });
    await page.getByRole("main", { name: "Base" }).waitFor();
    await page.locator('.file-row[data-path$="/Part.mo"]').dblclick();
    await page.getByRole("main", { name: "Part" }).waitFor({ timeout: 60_000 });
    await page.getByRole("radio", { name: "Icon", exact: true }).click();
    const stage = page.locator(".icon-stage");
    await stage.locator("ellipse").waitFor();
    /** Chooses the shape at that place of the plate, in percent, makes its line red, and saves. */
    const reddenAndSave = async (x: number, y: number) => {
      const box = (await stage.boundingBox())!;
      await page.mouse.click(box.x + (box.width * x) / 100, box.y + (box.height * y) / 100);
      await page.getByRole("radio", { name: "stroke: red" }).click();
      await page.waitForFunction(() => document.title.startsWith("● "));
      await page
        .getByRole("button", { name: /^Saved?$/ })
        .first()
        .click();
      await page.waitForFunction(() => !document.title.startsWith("● "));
    };

    await reddenAndSave(30, 50); // the line of Base
    const first = disk();
    assert.match(first, /Line\(points = \{\{-50, 0\}, \{50, 0\}\}, color = \{(?!0, 0, 0)/, first);
    assert.equal(fs.readFileSync(path.join(work, "Base.mo"), "utf8"), BASE);

    await reddenAndSave(50, 40); // its own ellipse
    const second = disk();
    assert.match(second, /Ellipse\(extent=\{\{-20,20\},\{20,-20\}\}, lineColor=\{(?!0,0,0)/, second);
    assert.equal(second.match(/Line\(/g)?.length, 1, second);
    assert.ok(second.includes("parameter Real k=1; // kept as written"), second);
    assert.equal(await page.getByText("Not saved", { exact: false }).count(), 0);
  } finally {
    await close();
  }
});
