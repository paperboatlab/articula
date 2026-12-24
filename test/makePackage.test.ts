// In a browser (paperboat#259, P7, articula#204): Make a package from these… in Files. Ctrl click two models, then the
// row menu offers the item with "2 files"; the kit's dialog shows each file and what takes it (`package make --dry-run`),
// what it becomes (a Modelica library, the package's module name) and, in a hub, its packages/ first; Make package runs
// `package make`, then `package install --from` it, the session loads the library, and one toast says how it went.
// A name you have a package of already is warned of (the dry run's `installed`), and Add files… offers the folder's
// other .mo files unticked (articula#225). A folder of that name in the place you chose is warned of before Make.
// PB_SHOTS=<dir> keeps the menu and the dialog in light and dark, against the mockup (make-package-p7-3a9f).
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { buildPage, dist, launch, skipBuilt, skipPage } from "./browser.ts";
import { openTank, reply } from "./tank.ts";

test("Make a package from these…: two models chosen in Files, made in the hub, installed and loaded", {
  skip: skipPage,
  timeout: 120_000,
}, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "articula-make-"));
  const browser = await launch();
  try {
    const url = await buildPage("make", dir);
    const page = await browser.newPage({ viewport: { width: 1100, height: 760 } });
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await page.goto(url);
    const calls = () => page.evaluate(() => window.calls.splice(0));
    const row = (name: string) => page.getByRole("treeitem", { name: new RegExp(`\\b${name}\\b`) });
    const shot = async (name: string) => {
      if (!process.env.PB_SHOTS) return;
      await page.screenshot({ path: path.join(process.env.PB_SHOTS, `articula-${name}.png`) });
      await page.emulateMedia({ colorScheme: "dark" });
      await page.evaluate(() => {
        document.documentElement.dataset.theme = "dark";
      });
      await page.waitForTimeout(400);
      await page.screenshot({ path: path.join(process.env.PB_SHOTS, `articula-${name}-dark.png`) });
      await page.emulateMedia({ colorScheme: "light" });
      await page.evaluate(() => {
        document.documentElement.dataset.theme = "light";
      });
      await page.waitForTimeout(400);
    };

    // folders start closed (paperboat-ui#360): open the package first
    await page.locator('[role=treeitem][data-path="/w/models"]').focus();
    await page.keyboard.press("ArrowRight");
    // Ctrl click two (Cmd on a Mac, where Ctrl click is a right click): chosen, nothing opened; the palette hears them
    await row("PumpStation").click({ modifiers: ["ControlOrMeta"] });
    await row("Valve").click({ modifiers: ["ControlOrMeta"] });
    assert.deepEqual(await page.evaluate(() => window.chosen), ["/w/models/PumpStation.mo", "/w/models/Valve.mo"]);
    assert.deepEqual(
      (await calls()).filter((c) => c.startsWith("open")),
      [],
      "a Ctrl click opens nothing",
    );
    await row("Valve").click({ button: "right" });
    const item = page.getByRole("menuitem", { name: /Make a package from these….*2 files/ });
    await item.waitFor();
    await shot("make-menu");
    await item.click();

    // the kit's dialog: each file and what takes it; Where is the hub's packages/
    const dialog = page.locator(".make-package");
    await dialog.getByText("Make a package from 2 files").waitFor();
    await dialog.getByText("From Articula: the models you selected.").waitFor();
    // a name you have a package of already: warned, from where it came, Make still on; another name, no warning
    await page.keyboard.type("control");
    const taken = dialog.locator(".make-taken");
    await taken.waitFor();
    assert.match((await taken.textContent()) ?? "", /A package named control is installed.*from paperboat-index/);
    assert.equal(
      await dialog.getByRole("button", { name: "Make package" }).isEnabled(),
      true,
      "a warning, never a refusal",
    );
    await page.keyboard.press("ControlOrMeta+A");
    await page.keyboard.type("my-tools");
    await dialog.getByText("MyTools").waitFor();
    assert.equal(await taken.count(), 0);
    // Add files…: the folder's other .mo files, unticked (Pipe.mo, Tank.mo); notes.md isn't a model, so not offered
    await dialog.getByRole("button", { name: "Add files…" }).click();
    const pipe = dialog.getByRole("group", { name: "Files" }).locator(".choice-row", { hasText: "models/Pipe.mo" });
    await pipe.waitFor();
    assert.equal(await pipe.locator("input").isChecked(), false, "added unticked");
    assert.equal(
      await dialog.getByRole("group", { name: "Files" }).locator(".choice-row", { hasText: "notes.md" }).count(),
      0,
    );
    assert.equal(
      await dialog.getByRole("group", { name: "Files" }).locator(".choice-row").count(),
      4,
      "the two chosen, then Pipe.mo and Tank.mo",
    );
    const text = (await dialog.textContent()) ?? "";
    assert.match(text, /Modelica library · omc/);
    assert.match(text, /2 \.mo/);
    assert.match(text, /models: CC-BY-4\.0; free, always/);
    assert.match(text, /In this hub: Pump study\/packages\/my-tools/);
    await shot("make-dialog");
    await dialog.getByRole("button", { name: "Make package" }).click();

    // made in the hub, installed for you, the library loaded; one toast
    await page.locator(".toast", { hasText: "my-tools 0.2.0 made" }).waitFor(); // the version make's answer says
    assert.match(
      (await page.locator(".toast", { hasText: "my-tools 0.2.0 made" }).textContent()) ?? "",
      /in Pump study\/packages\/my-tools · installed for you · 2 app packages/,
    );
    assert.equal(await dialog.count(), 0, "the dialog closed");
    const asked = (await calls()).filter((c) => !c.includes("--dry-run"));
    assert.deepEqual(asked, [
      "files /w",
      "make my-tools models/PumpStation.mo models/Valve.mo --license CC-BY-4.0",
      "install --from /hubs/pump-study/packages/my-tools",
      "load MyTools",
    ]);
    await shot("make-made");
    // one model's menu, nothing chosen: the item for it alone
    await page.keyboard.press("Escape");
    await row("Tank").click();
    await row("Tank").click({ button: "right" });
    await page.getByRole("menuitem", { name: /Make a package from these….*1 file/ }).waitFor();
    assert.deepEqual(errors, [], "no error in the page");
  } finally {
    await browser.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("a folder of that name in the place you chose is said from ~ and warned of, and Make is off", {
  skip: skipBuilt,
  timeout: 120_000,
}, async () => {
  const browser = await launch();
  try {
    const page = await browser.newPage();
    const asked: { name: string; to?: string }[] = [];
    // the App over a stand-in for the server: a hub, the home folder, and a mytools in ~/Packages alone
    await openTank(page, dist, (m) => {
      if (m.op === "workspace") return { kind: "hub", root: "/w", name: "Furuta Lab", hub: "h_w" };
      if (m.op === "recent") return { version: 1, recent: [], home: "/home/ada" };
      if (m.op !== "package_make") return reply(m);
      const { name, to } = m as unknown as { name: string; to?: string };
      asked.push({ name, to });
      const file = "/w/Tank.mo",
        folder = `${to ?? "/w/packages"}/${name}`;
      return {
        name,
        folder,
        there: folder === "/home/ada/Packages/mytools",
        files: [{ file, kind: "modelica-library", label: "Modelica library", by: "runtime omc" }],
        addons: [{ kind: "modelica-library", name: "Mytools", files: [file] }],
        installed: null,
      };
    });
    const row = page.getByRole("treeitem", { name: /\bTank\b/ });
    await row.click({ button: "right" });
    await page.getByRole("menuitem", { name: /Make a package from these/ }).click();
    const dialog = page.locator(".make-package"),
      make = dialog.getByRole("button", { name: "Make package" });
    await dialog.getByRole("textbox", { name: "Name" }).fill("mytools");
    await dialog.getByText("In this hub: Furuta Lab/packages/mytools").waitFor();
    await dialog.getByText("Mytools", { exact: true }).waitFor(); // what it becomes: the dry run has answered
    assert.equal(await dialog.locator(".make-taken").count(), 0);
    await dialog.getByRole("button", { name: "Choose…" }).click();
    await page.getByRole("textbox", { name: "The folder's path" }).fill("~/Packages");
    await page.keyboard.press("Enter");
    await dialog.getByText("~/Packages/mytools").waitFor();
    await dialog.getByText("mytools is already in this folder.").waitFor();
    assert.deepEqual(asked.at(-1), { name: "mytools", to: "/home/ada/Packages" });
    assert.equal(await make.isDisabled(), true);
    await dialog.getByRole("textbox", { name: "Name" }).fill("newtools");
    await dialog.locator(".make-taken").waitFor({ state: "detached" });
    assert.equal(await make.isDisabled(), false);
  } finally {
    await browser.close();
  }
});
