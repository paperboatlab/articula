// The Files tree lists a package's other files too, below its classes, as the other apps' trees do (articula#448).
import assert from "node:assert/strict";
import { test } from "node:test";
import { dist, launch, shot, skipBuilt } from "./browser.ts";
import { openTank, reply } from "./tank.ts";

const entries = [
  { name: "FurutaLab", path: "/w/FurutaLab", kind: "package", depth: 0 },
  { name: "Arm", path: "/w/FurutaLab/Arm.mo", kind: "class", classKind: "model", depth: 1 },
  { name: "Tank", path: "/w/Tank.mo", kind: "class", classKind: "model", depth: 0 },
];
const others = [
  { name: "Resources", path: "/w/FurutaLab/Resources", kind: "folder", depth: 1, at: 2 },
  { name: "swing.csv", path: "/w/FurutaLab/Resources/swing.csv", kind: "file", depth: 2, at: 2 },
  { name: "README.md", path: "/w/FurutaLab/README.md", kind: "file", depth: 1, at: 2 },
  { name: "notes.md", path: "/w/notes.md", kind: "file", depth: 0, at: 3 },
];

test("a package's other files stand below its classes in Files, and fold with it", {
  skip: skipBuilt,
  timeout: 60_000,
}, async () => {
  const browser = await launch();
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    await openTank(page, dist, (message) => (message.op === "tree" ? { root: "/w", entries, others } : reply(message)));
    const rows = page.getByRole("tree", { name: "Workspace" }).getByRole("treeitem");
    // a class's row starts with its glyph's letter
    const names = async () => (await rows.allInnerTexts()).map((text) => text.trim().split("\n").at(-1));
    const row = (name: string) => rows.filter({ hasText: name });
    await row("FurutaLab").waitFor();
    if (!(await row("Arm").count())) await row("FurutaLab").click();
    await row("Arm").waitFor();
    assert.deepEqual(await names(), ["FurutaLab", "Arm", "Resources", "README.md", "Tank", "notes.md"]);
    await row("Resources").click();
    await row("swing.csv").waitFor();
    for (const theme of ["light", "dark"] as const) {
      if (!process.env.PB_SHOTS) break;
      await page.emulateMedia({ colorScheme: theme });
      await page.waitForTimeout(500); // the colours change over a moment
      await shot(page, `files-tree-${theme}`);
    }
    await row("FurutaLab").click();
    await row("Arm").waitFor({ state: "detached" });
    assert.deepEqual(await names(), ["FurutaLab", "Tank", "notes.md"]);
  } finally {
    await browser.close();
  }
});

test("Files > More > Modelica files only hides the other files, says so, and is kept; off brings them back", {
  skip: skipBuilt,
  timeout: 60_000,
}, async () => {
  const browser = await launch();
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    const open = () =>
      openTank(page, dist, (message) => (message.op === "tree" ? { root: "/w", entries, others } : reply(message)));
    await open();
    const rows = page.getByRole("tree", { name: "Workspace" }).getByRole("treeitem");
    const names = async () => (await rows.allInnerTexts()).map((text) => text.trim().split("\n").at(-1));
    const notes = rows.filter({ hasText: "notes.md" });
    await notes.waitFor();
    const all = await names();
    const toggle = async () => {
      await page.getByRole("button", { name: /^More in Files/ }).click();
      await page.getByRole("menuitemcheckbox", { name: "Modelica files only" }).click();
    };
    await toggle();
    await notes.waitFor({ state: "detached" });
    assert.deepEqual(await names(), ["FurutaLab", "Tank"]);
    const chip = page.locator(".files-chip");
    assert.equal(await chip.innerText(), "Modelica files only");
    await shot(page, "files-modelica-only");
    await page.reload();
    await open();
    await chip.waitFor();
    assert.deepEqual(await names(), ["FurutaLab", "Tank"], "kept between visits");
    await toggle();
    await notes.waitFor();
    assert.deepEqual(await names(), all, "the tree of before");
    assert.equal(await chip.count(), 0);
  } finally {
    await browser.close();
  }
});
