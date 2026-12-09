import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { omcFrom, skipServer, startApp, tempDir } from "./browser.ts";

const skip = skipServer("array-modifier.test.ts", { omc: true });

const at = (x: number, y = 0) =>
  `annotation(Placement(transformation(origin = {${x}, ${y}}, extent = {{-10, -10}, {10, 10}})))`;
// a call inside an array's modifier (max), with the expression elements around it
const MODEL = `model Chain
  parameter Real R0 = 10;
  Modelica.Electrical.Analog.Basic.Resistor R[3](R = {R0, max(2*R0, 3), 22}) ${at(0)};
  Modelica.Electrical.Analog.Basic.Ground g ${at(0, -40)};
equation
  connect(R[1].p, g.p);
  connect(R[3].n, g.p);
end Chain;
`;

test("a call inside an array's modifier, R = {R0, max(2*R0, 3), 22}, opens: no blank page; the dialog writes each (#149)", {
  skip,
  timeout: 600_000,
}, async () => {
  const tmp = tempDir("articula-arraycall-");
  const work = path.join(tmp, "work");
  fs.mkdirSync(work);
  fs.writeFileSync(path.join(work, "Chain.mo"), MODEL);
  const { page, port, close } = await startApp(path.join(work, "Chain.mo"), tmp, { go: false });
  try {
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await page.goto(`http://127.0.0.1:${port}/`);
    await page.locator('.react-flow__node[data-id="R"]').waitFor({ timeout: 180_000 });
    await page.waitForTimeout(3000); // the views that read the model (the flat model, the source) have drawn
    assert.deepEqual(errors, []);
    assert.equal(await page.locator('.react-flow__node[data-id="R"]').count(), 1, "the diagram is there");

    // the component dialog on the array writes `each R = 5`, as the popover does, not a modifier omc refuses (#149)
    const omc = omcFrom(page, port);
    await page.locator('.react-flow__node[data-id="R"]').dblclick();
    const dlg = page.getByRole("dialog", { name: "R" });
    await dlg.getByLabel("R", { exact: true }).fill("5", { timeout: 60_000 });
    assert.match(await dlg.getByLabel("The declaration after OK").innerText(), /R\[3\]\(each R = 5\)/);
    await dlg.getByRole("button", { name: "OK" }).click();
    await dlg.waitFor({ state: "detached" });
    assert.match(await omc("list(Chain)"), /R\[3\]\(each R = 5\)/);
    assert.match(await omc("checkModel(Chain)"), /completed successfully/);
  } finally {
    await close();
  }
});
