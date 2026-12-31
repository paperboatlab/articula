// A guest's window: what only the host's computer can do is greyed and says why, running code too unless the hub was
// shared with --run-code, and what a guest may do works: the hub's files open, Save as replaces none, and an example
// is copied into the hub.
// Needs: the app shared (share/), the server's guest rules, the live routes and live text in the Text view.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import type { Page } from "playwright-core";
import { launch, tempDir } from "../browser.ts";
import { ended } from "../run-cards.ts";
import { startFront } from "./front.ts";
import { furutaLab, onDisk } from "./hub.ts";
import { needs } from "./needs.ts";
import { signIn } from "./people.ts";
import { openText, textSeen, typeAfter } from "./text.ts";

const DESKTOP = "Available in desktop Articula.";
const HOST = "Only on the computer that shares this hub.";
const RUN = "The host hasn't let you run code in this hub. Ask the host to allow it.";
// one dot, 1 × 1
const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
  "base64",
);

/** Why the menu's item is off, or "" when it works. */
async function off(page: Page, menu: string, item: string) {
  await page.locator(`[data-menu="${menu}"]`).click();
  const entry = page.locator(".menu-item", { hasText: item }).first();
  const why = (await entry.getAttribute("aria-disabled")) ? await entry.getAttribute("title") : "";
  await page.keyboard.press("Escape");
  return why;
}

for (const execute of [false, true])
  test(`a guest ${execute ? "with" : "without"} --run-code sees what only the host can do greyed`, {
    skip: needs("share", "guestRules", "liveRoutes", "liveText"),
    timeout: 180_000,
  }, async () => {
    const tmp = tempDir("articula-shared-guest-");
    const root = furutaLab(tmp);
    let front: Awaited<ReturnType<typeof startFront>> | undefined;
    let browser: Awaited<ReturnType<typeof launch>> | undefined;
    try {
      front = await startFront(root, { execute });
      browser = await launch();
      const { page, errors } = await signIn(browser, front, "Ada", { patience: 60_000 });
      await page.locator('.file-row[data-path$="/Pendulum.mo"]').click();
      const simulate = page.locator(".run-notch").getByRole("button", { name: "Simulate", exact: true });
      await page.keyboard.press("Control+.");
      await simulate.waitFor();
      // the server says whether code may run a moment after the page is up
      if (execute)
        await page.waitForFunction(() => !document.querySelector(".run-notch [aria-label=Simulate]:disabled"));

      for (const item of ["Open folder…", "Close hub"]) assert.equal(await off(page, "file", item), DESKTOP, item);
      for (const item of ["New model", "Open file…", "Save as…"]) assert.equal(await off(page, "file", item), "", item);
      assert.equal(await off(page, "model", "Manage runtimes…"), HOST);
      for (const item of ["Check", "Import", "Export…"]) assert.equal(await off(page, "model", item), "", item);
      for (const [menu, item] of [
        ["model", "Simulate"],
        ["view", "C++"],
      ])
        assert.equal(await off(page, menu, item), execute ? "" : RUN, item);

      // the Text view's switch: C++ is made by running code
      await page.getByRole("radiogroup", { name: "View", exact: true }).getByRole("radio", { name: "Text" }).click();
      const texts = page.getByRole("radiogroup", { name: "Text of the model" });
      const cpp = texts.getByRole("radio", { name: "C++" });
      assert.equal(await cpp.getAttribute("title"), execute ? "The code of the model's station" : RUN);
      assert.equal(await cpp.locator(".seg-off").count(), execute ? 0 : 1);
      if (!execute) {
        await cpp.click();
        assert.equal(
          await texts.getByRole("radio", { name: "Model", exact: true }).getAttribute("aria-checked"),
          "true",
        );
        assert.equal(await page.locator(".code-about").count(), 0, "the model's own text stays");
      }

      // Files' row menu makes no package here
      await page.locator('.file-row[data-path$="/Pendulum.mo"]').click({ button: "right" });
      const make = page.getByRole("menuitem", { name: /^Make a package/ });
      assert.deepEqual([await make.getAttribute("aria-disabled"), await make.getAttribute("title")], ["true", HOST]);
      await page.keyboard.press("Escape");

      // the packages page: the list to read, a line, and its keys greyed
      await page.locator('[data-menu="model"]').click();
      await page.locator(".menu-item", { hasText: "Libraries…" }).click();
      await page.getByText("Only the host can install or upgrade libraries.").waitFor();
      await page.locator(".pb-host-only").getByRole("button", { name: "Upgrade all" }).waitFor();
      assert.equal(await page.getByRole("button", { name: "Upgrade all" }).isDisabled(), true);
      await page.getByText("on the host's computer").waitFor();
      assert.equal(await page.getByText("yours, in every workspace").count(), 0);
      await page.keyboard.press("Escape");

      // File › Sign out of shared hub, as in the other apps
      await page.locator('[data-menu="file"]').click();
      await page.getByRole("menuitem", { name: "Sign out of shared hub" }).waitFor();
      await page.keyboard.press("Escape");

      // the run key, and Ctrl R
      await page.keyboard.press("Control+.");
      await simulate.waitFor();
      assert.equal(await simulate.isDisabled(), !execute);
      if (execute) {
        await page.keyboard.press("Control+r");
        await ended(page, 1);
      } else {
        assert.equal(await simulate.getAttribute("title"), RUN);
        await page.keyboard.press("Control+r");
        await page.waitForTimeout(2000);
        assert.equal(await page.getByRole("button", { name: "Stop", exact: true }).count(), 0, "nothing ran");
      }
      assert.deepEqual(errors, []);
    } finally {
      await browser?.close();
      await front?.close();
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

test("a guest's search finds the hub's own models, and places one", {
  skip: needs("share", "guestRules", "liveRoutes", "liveText"),
  timeout: 180_000,
}, async () => {
  const tmp = tempDir("articula-shared-guest-parts-");
  const root = furutaLab(tmp);
  let front: Awaited<ReturnType<typeof startFront>> | undefined;
  let browser: Awaited<ReturnType<typeof launch>> | undefined;
  try {
    front = await startFront(root);
    browser = await launch();
    const { page, errors } = await signIn(browser, front, "Ada", { patience: 60_000 });
    await page.locator('.file-row[data-path$="/Pendulum.mo"]').click();
    await page.getByRole("main", { name: "Pendulum" }).waitFor();
    await page.keyboard.press("Control+k");
    // a model of the hub that nobody has opened, by a word of its sentence
    await page.getByRole("combobox").fill("holds the rod");
    const balance = page.locator('[id="pb-search-Balance"]');
    await balance.locator(".part-mark").waitFor({ timeout: 60_000 });
    // the open model goes into no model of its own name
    await page.getByRole("combobox").fill("pendulum");
    await page.waitForTimeout(500);
    assert.equal(await page.locator('[id="pb-search-Pendulum"]').count(), 0);
    await page.getByRole("combobox").fill("holds the rod");
    await balance.click();
    await page.locator(".react-flow__node").first().waitFor({ timeout: 60_000 });
    assert.deepEqual(errors, []);
  } finally {
    await browser?.close();
    await front?.close();
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("a guest opens the hub's files, saves a copy that replaces none, and copies an example into it", {
  skip: needs("share", "guestRules", "liveRoutes", "liveText"),
  timeout: 180_000,
}, async () => {
  const tmp = tempDir("articula-shared-guest-files-");
  const root = furutaLab(tmp);
  const before = onDisk(root);
  let front: Awaited<ReturnType<typeof startFront>> | undefined;
  let browser: Awaited<ReturnType<typeof launch>> | undefined;
  try {
    front = await startFront(root);
    browser = await launch();
    const { page, errors } = await signIn(browser, front, "Ada", { patience: 60_000 });
    const picker = page.locator(".open-file");
    const file = async (item: string) => {
      await page.locator('[data-menu="file"]').click();
      await page.locator(".menu-item", { hasText: item }).first().click();
    };
    const row = (name: string) => picker.locator(".file-row", { hasText: name }).click();
    const shows = (words: string) => page.locator(".stage-text .cm-line", { hasText: words }).first().waitFor();

    // Save as, onto a name that is taken: a numbered copy of the text as it stands, and nothing replaced
    await openText(page, "Pendulum.mo");
    await typeAfter(page, "model Pendulum", "// typed by a guest");
    await file("Save as…");
    await row("Control");
    await row("Balance.mo");
    assert.equal(await picker.getByRole("button", { name: "Replace" }).count(), 0);
    await picker.getByRole("button", { name: "Save", exact: true }).click();
    await page.locator(".toast", { hasText: "Saved as Balance-2.mo" }).waitFor();
    const saved = onDisk(root);
    assert.match(saved["Control/Balance-2.mo"], /model Pendulum[\s\S]*typed by a guest/);
    assert.equal(saved["Control/Balance.mo"], before["Control/Balance.mo"]);

    // Open file: the hub's files, as the tree lists them
    await file("Open file…");
    await row("Control");
    await row("Balance.mo");
    await picker.getByRole("button", { name: "Open", exact: true }).click();
    await shows("model Balance");

    // an example: a new folder of the hub, and its model
    await page.keyboard.press("Control+k");
    await page.getByRole("combobox").fill("Copy example: 01");
    // the command's own row: the guide's, "Look for …", has these words too
    await page.getByRole("option", { name: /^Copy example: 01/ }).click();
    await page.locator(".toast", { hasText: "Copied 01" }).waitFor();
    await shows("model Decay");
    assert.match(onDisk(root)["01-decay/Decay.mo"], /model Decay/);
    assert.ok((await textSeen(page)).includes("model Decay"));
    assert.deepEqual(errors, []);
  } finally {
    await browser?.close();
    await front?.close();
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("a guest reads the host's guide with F1, in the docs window over the work", {
  skip: needs("share", "guestRules", "liveRoutes", "liveText"),
  timeout: 180_000,
}, async () => {
  const tmp = tempDir("articula-shared-guest-docs-");
  const root = furutaLab(tmp);
  let front: Awaited<ReturnType<typeof startFront>> | undefined;
  let browser: Awaited<ReturnType<typeof launch>> | undefined;
  try {
    front = await startFront(root);
    browser = await launch();
    const { page, errors } = await signIn(browser, front, "Ada", { patience: 60_000 });
    await page.locator('.file-row[data-path$="/Pendulum.mo"]').click();
    assert.equal(await off(page, "help", "Articula docs"), "");
    await page
      .locator(".react-flow__pane")
      .first()
      .click({ position: { x: 20, y: 200 } }); // the keys on the diagram
    await page.keyboard.press("F1");
    // the guide is the host's build's, read through the hub: under the app's own path, at the diagram's page
    const frame = page.frameLocator(".pb-docs-frame");
    await frame.getByRole("heading", { name: "The model", exact: true }).waitFor();
    const at = await page
      .locator(".pb-docs-frame")
      .evaluate((f: HTMLIFrameElement) => f.contentWindow!.location.pathname + f.contentWindow!.location.hash);
    assert.ok(at.startsWith(`${new URL(page.url()).pathname}docs/`), at);
    assert.ok(at.endsWith("reference/interface.html#the-model"), at);
    await page.keyboard.press("F1");
    await page.locator(".pb-docs-window.closed").waitFor({ state: "attached" });
    assert.deepEqual(errors, []);
  } finally {
    await browser?.close();
    await front?.close();
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("a guest sees the pictures of a library class's documentation in Help (articula#866)", {
  skip: needs("share", "guestRules", "liveRoutes", "liveText"),
  timeout: 180_000,
}, async () => {
  const tmp = tempDir("articula-shared-guest-pictures-");
  const root = furutaLab(tmp);
  // a package of the hub, its documentation with a picture of its own. No class of the Standard Library: the job that
  // runs these scenarios installs none (the C++ tests have the guest's rule for an installed library)
  const picture = `<img src=\\"modelica://Lab/Resources/rig.png\\"/>`;
  fs.mkdirSync(path.join(root, "Lab/Resources"), { recursive: true });
  fs.writeFileSync(path.join(root, "Lab/package.mo"), "package Lab\nend Lab;\n");
  fs.writeFileSync(path.join(root, "Lab/Resources/rig.png"), PNG);
  fs.writeFileSync(path.join(root, "Lab/Dot.mo"), "within Lab;\nmodel Dot\nend Dot;\n");
  fs.writeFileSync(
    path.join(root, "Lab/Rig.mo"),
    `within Lab;
model Rig
  Lab.Dot r annotation(Placement(transformation(extent = {{-10, -10}, {10, 10}})));
  annotation(Documentation(info = "<html>${picture}</html>"));
end Rig;
`,
  );
  let front: Awaited<ReturnType<typeof startFront>> | undefined;
  let browser: Awaited<ReturnType<typeof launch>> | undefined;
  try {
    front = await startFront(root);
    browser = await launch();
    const { page, errors } = await signIn(browser, front, "Ada", { patience: 60_000 });
    await page.locator('.file-row[data-path$="/Rig.mo"]').click();
    await page.locator('.react-flow__node[data-id="r"]').click();
    await page.keyboard.press("F1");
    const help = page.getByRole("dialog", { name: "Help" });
    await help.getByRole("searchbox", { name: "Search help" }).fill("Lab.Rig");
    await help.getByRole("option").filter({ hasText: "Lab.Rig" }).first().click();
    await help.locator(".help-page h2").getByText("Lab.Rig", { exact: true }).waitFor();
    await page.waitForFunction(
      () => {
        const picture = document.querySelector<HTMLImageElement>(".help-html img");
        return !!picture?.complete && picture.naturalWidth === 1;
      },
      null,
      { timeout: 60_000 },
    );
    assert.deepEqual(errors, []);
  } finally {
    await browser?.close();
    await front?.close();
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
