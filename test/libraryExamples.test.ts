// End to end in a browser: the Modelica Standard Library's examples, interfaces and types are found in the Library and
// in Ctrl K and opened read-only; of them only an Interfaces package's connectors are placed on a diagram (#170). Needs the built page (npm run build), the
// built server (npm run build:server), omc (paperboat's omc runtime) with the library, and a Chrome or Chromium; skipped
// without.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { skipServer, startApp, tempDir } from "./browser.ts";

const skip = skipServer("libraryExamples.test.ts", { omc: true });

test("an example is opened from the Library and from Ctrl K, and dragged onto a diagram only says so", {
  skip,
  timeout: 240_000,
}, async () => {
  const tmp = tempDir("articula-examples-");
  const work = path.join(tmp, "work");
  fs.mkdirSync(work);
  fs.writeFileSync(path.join(work, "Tank.mo"), "model Tank\nend Tank;\n");
  const { page, close } = await startApp(path.join(work, "Tank.mo"), tmp);
  try {
    page.setDefaultTimeout(60_000);
    await page.getByRole("main", { name: "Tank" }).waitFor();
    await page.getByRole("tab", { name: "Library" }).click();
    await page.locator(".library .tree-num").first().waitFor(); // the library is read
    const row = (name: string) =>
      page
        .locator('.library [role="treeitem"]')
        .filter({ has: page.locator(`.tree-name:text-is("${name}")`) })
        .first();
    const cards = page.locator(".lib-cards-col");
    const card = (name: string) =>
      cards.locator(".library-card").filter({ has: page.locator(`b.card-name:text-is("${name}")`) });
    const words = (all: string[]) => all.map((t) => t.replace(/\s+/g, " ").trim());

    // a package's cards are its parts, as before
    for (const name of ["Modelica", "Electrical", "Analog"]) await row(name).locator(".tree-caret").click();
    await row("Analog").locator(".tree-name").click();
    await cards.locator(".library-card").first().waitFor();
    assert.equal(await card("ChuaCircuit").count(), 0);

    // its Examples have a row of their own: opened, not added
    await row("Examples").locator(".tree-name").click();
    const chua = card("ChuaCircuit");
    await chua.waitFor();
    assert.equal(await chua.getByRole("button", { name: /^Add/ }).count(), 0, "no Add on an example");
    assert.match((await chua.getAttribute("title"))!, /^Double-click to open \(read-only\)\n/);
    await chua.scrollIntoViewIfNeeded(); // a menu closes when its list scrolls under it
    await chua.getByRole("button", { name: "More for ChuaCircuit" }).click();
    const menu = page.getByRole("menu", { name: "ChuaCircuit" });
    await menu.waitFor();
    assert.deepEqual(words(await menu.getByRole("menuitem").allInnerTexts()), [
      "Open (read-only) double-click",
      "Duplicate into the workspace…",
      "Extend into a new model…",
      "Documentation",
      "Copy name",
    ]);
    await page.keyboard.press("Escape");

    // dragged onto the diagram: it says why nothing came, and the model is as it was
    await chua.dragTo(page.locator(".canvas"));
    await page.getByText("ChuaCircuit isn't a part to place: double-click it in the Library to open it").waitFor();
    assert.equal(await page.locator(".react-flow__node").count(), 0);
    assert.equal(fs.readFileSync(path.join(work, "Tank.mo"), "utf8"), "model Tank\nend Tank;\n");

    // double-click opens it, read-only
    await chua.dblclick();
    await page.getByRole("region", { name: "ChuaCircuit, read-only" }).waitFor();

    // an interface is found by the Library's search and offers Extend
    await page.getByLabel("Search components").fill("OnePort");
    await cards.getByRole("button", { name: "Search everywhere" }).click(); // not in the package that is chosen
    const onePort = card("OnePort").first();
    await onePort.scrollIntoViewIfNeeded();
    await onePort.getByRole("button", { name: "More for OnePort" }).click();
    await page.getByRole("menuitem", { name: "Extend into a new model…" }).waitFor();
    await page.keyboard.press("Escape");

    // Ctrl K: under Classes, opened by Enter
    await page.keyboard.press("ControlOrMeta+k");
    await page.keyboard.type("CauerLowPassAnalog");
    const found = page.locator("#pb-search-list [role=option]", { hasText: "CauerLowPassAnalog" }).first();
    await found.waitFor();
    await page.locator("#pb-search-list .search-group", { hasText: "Classes" }).waitFor();
    await found.click();
    await page.getByRole("region", { name: "CauerLowPassAnalog, read-only" }).waitFor();
  } finally {
    await close();
  }
});

const SHAFT = `model Shaft
  Modelica.Mechanics.Rotational.Components.Inertia inertia(J = 1)
    annotation(Placement(transformation(extent = {{-10, -10}, {10, 10}})));
end Shaft;
`;

const RIG = `model Rig
  Shaft shaft annotation(Placement(transformation(extent = {{-10, -10}, {10, 10}})));
end Rig;
`;

test("a connector of an Interfaces package is placed like a part, and is a port of the model", {
  skip,
  timeout: 240_000,
}, async () => {
  const tmp = tempDir("articula-connector-");
  const work = path.join(tmp, "work");
  fs.mkdirSync(work);
  const file = path.join(work, "Shaft.mo");
  fs.writeFileSync(file, SHAFT);
  fs.writeFileSync(path.join(work, "Rig.mo"), RIG);
  const { page, close } = await startApp(file, tmp);
  /** The file, saved, once it says what `say` looks for: an edit is on its way when it is saved, or comes with the next. */
  const saved = async (say: RegExp) => {
    for (let n = 0; n < 100 && !say.test(fs.readFileSync(file, "utf8")); n++) {
      await page.keyboard.press("ControlOrMeta+s");
      await page.waitForTimeout(200);
    }
    const text = fs.readFileSync(file, "utf8");
    assert.match(text, say);
    return text;
  };
  try {
    page.setDefaultTimeout(60_000);
    await page.getByRole("main", { name: "Shaft" }).waitFor();
    const nodes = page.locator(".react-flow__node");
    // a port's handle to drag from and the one to drop on lie in one place
    const handle = (part: string, id: string) =>
      page.locator(`.react-flow__node[data-id="${part}"] .react-flow__handle[data-handleid="${id}"]`).first();
    await page.getByRole("tab", { name: "Library" }).click();
    await page.locator(".library .tree-num").first().waitFor(); // the library is read
    const row = (name: string) =>
      page
        .locator('.library [role="treeitem"]')
        .filter({ has: page.locator(`.tree-name:text-is("${name}")`) })
        .first();
    for (const name of ["Modelica", "Mechanics", "Rotational"]) await row(name).locator(".tree-caret").click();
    await row("Interfaces").locator(".tree-name").click();
    const card = (name: string) =>
      page.locator(".lib-cards-col .library-card").filter({ has: page.locator(`b.card-name:text-is("${name}")`) });

    // a connector's card is a part's; a partial model's beside it is one to open
    const flange = card("Flange_a");
    await flange.waitFor();
    assert.match((await flange.getAttribute("title"))!, /^Drag onto canvas, or double-click to place\n/);
    assert.equal(await flange.getByRole("button", { name: /^Add/ }).count(), 1);
    assert.match((await card("PartialTwoFlanges").getAttribute("title"))!, /^Double-click to open \(read-only\)\n/);

    // dropped left of the inertia, it stands there
    await nodes.first().waitFor();
    const inertia = (await nodes.first().boundingBox())!;
    const canvas = (await page.locator(".canvas").boundingBox())!;
    const drop = { x: inertia.x - 120, y: inertia.y + inertia.height / 2 };
    await flange.dragTo(page.locator(".canvas"), {
      targetPosition: { x: drop.x - canvas.x, y: drop.y - canvas.y },
    });
    await page.waitForFunction(() => document.querySelectorAll(".react-flow__node").length === 2);
    const ids = await nodes.evaluateAll((els) => els.map((e) => e.getAttribute("data-id")!));
    const own = ids.find((id) => id !== "inertia")!;
    const text = await saved(new RegExp(`Modelica\\.Mechanics\\.Rotational\\.Interfaces\\.Flange_a ${own}\\b`));
    assert.match(text, new RegExp(`Flange_a ${own}\\s+annotation\\s*\\(\\s*Placement`));
    const stands = (await page.locator(`.react-flow__node[data-id="${own}"]`).boundingBox())!;
    assert.ok(Math.abs(stands.x + stands.width / 2 - drop.x) < 30, "across");
    assert.ok(Math.abs(stands.y + stands.height / 2 - drop.y) < 30, "down");

    // a wire from it to the inertia's flange
    const centre = async (at: ReturnType<typeof handle>) => {
      const b = (await at.boundingBox())!;
      return [b.x + b.width / 2, b.y + b.height / 2] as const;
    };
    const [fx, fy] = await centre(handle(own, own));
    const [tx, ty] = await centre(handle("inertia", "flange_a"));
    await page.mouse.move(fx, fy);
    await page.mouse.down();
    await page.mouse.move((fx + tx) / 2, (fy + ty) / 2, { steps: 5 });
    await page.mouse.move(tx, ty, { steps: 5 });
    await page.mouse.up();
    await saved(new RegExp(`connect\\((${own}, inertia\\.flange_a|inertia\\.flange_a, ${own})\\)`));

    // the icon view has it on the side it was put, as the model's own ports are
    await page.getByRole("radio", { name: "Icon", exact: true }).click();
    const port = page.locator(".icon-port title");
    await port.first().waitFor({ state: "attached" });
    assert.match((await port.allTextContents()).join("; "), new RegExp(`^${own} · left \\d+$`));

    // by Add, and from Ctrl K, as any part
    await page.getByRole("radio", { name: "Diagram", exact: true }).click();
    await card("Support").getByRole("button", { name: /^Add/ }).click();
    await page.waitForFunction(() => document.querySelectorAll(".react-flow__node").length === 3);
    await page.keyboard.press("ControlOrMeta+k");
    await page.keyboard.type("Flange_b");
    await page.locator("#pb-search-list [role=option]", { hasText: "Rotational.Interfaces" }).first().click();
    await page.waitForFunction(() => document.querySelectorAll(".react-flow__node").length === 4);
    await saved(/Rotational\.Interfaces\.Support /);
    await saved(/Rotational\.Interfaces\.Flange_b /);

    // a part of this model has the port
    await page.getByRole("tab", { name: "Files" }).click();
    await page.locator(".side-files").getByText("Rig", { exact: true }).click();
    await page.getByRole("main", { name: "Rig" }).waitFor();
    await handle("shaft", own).waitFor({ state: "attached" });
  } finally {
    await close();
  }
});
