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
    await page.waitForTimeout(3000); // the views that read the model have drawn
    assert.deepEqual(errors, []);
    assert.equal(await page.locator('.react-flow__node[data-id="R"]').count(), 1, "the diagram is there");

    // the component dialog on the array writes `each R = 5`, as the popover does, not a modifier omc refuses (#149)
    const omc = omcFrom(page, port);
    await page.locator('.react-flow__node[data-id="R"]').dblclick();
    const dlg = page.getByRole("dialog", { name: "R" });
    await dlg.getByRole("textbox", { name: "R", exact: true }).fill("5", { timeout: 60_000 }); // a group is named R too
    assert.match(await dlg.getByLabel("The declaration after OK").innerText(), /R\[3\]\(each R = 5\)/);
    await dlg.getByRole("button", { name: "OK" }).click();
    await dlg.waitFor({ state: "detached" });
    assert.match(await omc("list(Chain)"), /R\[3\]\(each R = 5\)/);
    assert.match(await omc("checkModel(Chain)"), /completed successfully/);
  } finally {
    await close();
  }
});

// an array's name for a value that the text has with an `each`, and for one that it doesn't set
const GAINS = `model Plant
  parameter Real gains[3] = {1, 2, 3};
  Modelica.Blocks.Sources.Constant g[3](each k = 1) ${at(-40)};
  Modelica.Blocks.Sources.Constant n[3] ${at(40)};
end Plant;
`;

test("an array's name takes the place of an each, from the dialog and from the popover, and one Ctrl Z brings it back", {
  skip,
  timeout: 600_000,
}, async () => {
  const tmp = tempDir("articula-arrayname-");
  const work = path.join(tmp, "work");
  fs.mkdirSync(work);
  const file = path.join(work, "Plant.mo");
  fs.writeFileSync(file, GAINS);
  const { page, port, close } = await startApp(file, tmp);
  /** The file, once what was changed is saved. */
  const saved = async (is: string) => {
    await page.keyboard.press("ControlOrMeta+s");
    for (let i = 0; i < 100 && fs.readFileSync(file, "utf8") !== is; i++) await page.waitForTimeout(200);
    assert.equal(fs.readFileSync(file, "utf8"), is);
  };
  const node = (part: string) => page.locator(`.react-flow__node[data-id="${part}"]`);
  const ways = {
    async dialog(part: string) {
      await node(part).dblclick({ position: { x: 5, y: 5 } });
      const dialog = page.getByRole("dialog", { name: part, exact: true });
      await dialog.getByLabel("k", { exact: true }).fill("gains", { timeout: 60_000 });
      assert.match(await dialog.getByLabel("The declaration after OK").innerText(), /\[3\]\(k = gains\)/);
      await dialog.getByRole("button", { name: "OK" }).click();
      await dialog.waitFor({ state: "detached" });
    },
    async popover(part: string) {
      await node(part).click({ position: { x: 5, y: 5 } });
      const popover = page.getByRole("dialog", { name: `${part} parameters` });
      await popover.getByTitle("Bind k to a variable").click();
      await popover.getByRole("option", { name: "= gains" }).click();
      await popover.locator(".studio-bound-ref", { hasText: "gains" }).waitFor();
      await page.keyboard.press("Escape");
      await page.locator(".canvas").focus();
    },
  };
  try {
    await node("n").waitFor({ timeout: 180_000 });
    for (const [way, set] of Object.entries(ways))
      for (const [part, was] of Object.entries({ g: "g[3](each k = 1)", n: "n[3]" })) {
        await set(part);
        await saved(GAINS.replace(was, `${part}[3](k = gains)`));
        assert.match(await omcFrom(page, port)("checkModel(Plant)"), /completed successfully/, `${part}, ${way}`);
        await page.keyboard.press("ControlOrMeta+z");
        await saved(GAINS);
      }
  } finally {
    await close();
  }
});
