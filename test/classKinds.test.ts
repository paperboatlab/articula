// What stands at a class follows its kind: its tab's mark is that of its row in Files, and a type (an enumeration) offers
// neither Diagram nor Icon, an expandable connector its Icon. Needs the built page and server, omc and Chrome.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { shot, skipServer, startApp, tempDir } from "./browser.ts";

const skip = skipServer("classKinds.test.ts", { omc: true });
const FILES = {
  "package.mo": 'package Lab "Example"\nend Lab;\n',
  "package.order": "Tank\nMode\nBus\nPort\n",
  "Tank.mo": "within Lab;\nmodel Tank\n  Real h(start = 1, fixed = true);\nequation\n  der(h) = -h;\nend Tank;\n",
  "Mode.mo": "within Lab;\ntype Mode = enumeration(off, on);\n",
  "Bus.mo": "within Lab;\nexpandable connector Bus\nend Bus;\n",
  "Port.mo": "within Lab;\nconnector Port\n  Real p;\n  flow Real q;\nend Port;\n",
};

test("a class's tab and views follow its kind", { skip, timeout: 240_000 }, async () => {
  const tmp = tempDir("articula-kinds-"),
    lab = path.join(tmp, "work", "Lab");
  fs.mkdirSync(lab, { recursive: true });
  for (const [name, text] of Object.entries(FILES)) fs.writeFileSync(path.join(lab, name), text);
  const { page, close } = await startApp(path.join(lab, "Tank.mo"), tmp);
  try {
    const tab = page.getByRole("tablist", { name: "Open models" }).getByRole("tab", { selected: true });
    const views = page.getByRole("radiogroup", { name: "View", exact: true }).getByRole("radio");
    const row = (name: string) => page.locator(`[role=treeitem][data-path$="/${name}"]`);
    await tab.filter({ hasText: "Tank" }).waitFor({ timeout: 100_000 });
    for (const [name, mark, has] of [
      ["Tank", "M", ["Diagram", "Icon", "Text"]],
      ["Mode", "T", ["Text"]],
      ["Bus", "C", ["Icon", "Text"]],
      ["Port", "C", ["Icon", "Text"]],
    ] as const) {
      await row(`${name}.mo`).click();
      await tab.filter({ hasText: name }).waitFor({ timeout: 60_000 });
      const offered = async () => (await views.allInnerTexts()).map((t) => t.trim());
      for (let i = 0; i < 100 && (await offered()).length !== has.length; i++) await page.waitForTimeout(100);
      assert.deepEqual(await offered(), [...has], name);
      assert.equal(await tab.locator(".ck").innerText(), mark, `${name}'s tab`);
      assert.equal(await row(`${name}.mo`).locator(".ck").innerText(), mark, `${name}'s row`);
      await shot(page, `kinds-${name}`);
    }
  } finally {
    await close();
  }
});
