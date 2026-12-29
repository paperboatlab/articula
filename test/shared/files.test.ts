// Files in a shared hub follow what the others do (articula#639): a class that one person makes, renames or removes comes
// into the other's list, or leaves it, at once; whoever still shows one that is gone is told who took it, and nothing they
// do brings it back.
// Needs: the app shared (share/), the server's guest rules, the live routes and live text.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import type { Page } from "playwright-core";
import { launch, tempDir } from "../browser.ts";
import { startFront } from "./front.ts";
import { furutaLab, onDisk } from "./hub.ts";
import { needs } from "./needs.ts";
import { signIn } from "./people.ts";

/** What the server says to a page, held back from `hold` until `release`, which passes it on in the order it came. */
function holding() {
  let kept: (() => void)[] | undefined;
  return {
    hold() {
      kept = [];
    },
    release() {
      for (const pass of kept ?? []) pass();
      kept = undefined;
    },
    watch(page: Page) {
      void page.routeWebSocket(/\/articula\/$/, (socket) => {
        const server = socket.connectToServer();
        server.onMessage((said) => {
          if (kept) kept.push(() => socket.send(said));
          else socket.send(said);
        });
      });
    },
  };
}

test("a class that one person makes, renames or removes does so in the other's Files, and isn't saved back", {
  skip: needs("share", "guestRules", "liveRoutes", "liveText"),
  timeout: 240_000,
}, async () => {
  const tmp = tempDir("articula-shared-files-");
  const root = furutaLab(tmp);
  const spare = path.join(root, "Spare.mo");
  fs.writeFileSync(spare, "model Spare\nend Spare;\n");
  let front: Awaited<ReturnType<typeof startFront>> | undefined;
  let browser: Awaited<ReturnType<typeof launch>> | undefined;
  const bens = holding();
  try {
    front = await startFront(root);
    browser = await launch();
    const people = [
      await signIn(browser, front, "Ada", { patience: 30_000 }),
      await signIn(browser, front, "Ben", { patience: 30_000, watch: bens.watch }),
    ];
    const [ada, ben] = people.map((p) => p.page) as [Page, Page];
    const row = (page: Page, name: string) => page.locator(`.file-row[data-path$="/${name}.mo"]`);
    const files = () => Object.keys(onDisk(root)).sort();
    const before = files();
    const notice = ben.locator(".stage .notice");
    const shows = (page: Page, name: string) => page.waitForFunction((t) => document.title === t, `${name} · Articula`);
    for (const page of [ada, ben]) {
      await row(page, "Pendulum").click();
      await shows(page, "Pendulum.mo");
      await page.getByRole("radio", { name: "Diagram", exact: true }).click();
    }

    await ada.keyboard.press("ControlOrMeta+Shift+n");
    await ada.getByRole("dialog").getByRole("textbox").first().fill("Fresh");
    await ada.keyboard.press("Enter");
    await row(ben, "Fresh").waitFor();
    await shows(ben, "Pendulum.mo"); // what Ben shows is as it was

    // a new name, while Ben has the class open
    await row(ben, "Fresh").click();
    await shows(ben, "Fresh.mo");
    await row(ada, "Fresh").click({ button: "right" });
    await ada.getByRole("menuitem", { name: /Rename/ }).click();
    await ada.getByLabel("New class name").fill("Gainer");
    await ada.getByRole("button", { name: "Rename", exact: true }).click(); // once it knows what uses the class
    await row(ben, "Gainer").waitFor();
    assert.equal(await row(ben, "Fresh").count(), 0);
    await shows(ben, "Gainer.mo"); // his window went along
    await ben.keyboard.press("ControlOrMeta+s");
    await ben.waitForTimeout(1000);
    assert.deepEqual(files(), [...before, "Gainer.mo"].sort(), "nothing wrote Fresh again");

    // removed, while Ben has it open: he is told, and neither Ctrl S nor something drawn on it brings it back
    await row(ada, "Gainer").click();
    await row(ada, "Gainer").press("Delete");
    await row(ben, "Gainer").waitFor({ state: "detached" });
    await notice.getByText("Ada moved Gainer.mo to the trash.").waitFor();
    await ben.locator(".pb-banner", { hasText: "Moved to the trash" }).waitFor();
    await ben.keyboard.press("ControlOrMeta+s");
    await ben.keyboard.press("Escape");
    await ben.locator(".react-flow__pane").click({ position: { x: 200, y: 200 } });
    await ben.keyboard.press("t");
    await ben.locator(".react-flow__pane").click({ position: { x: 240, y: 200 } });
    await ben.waitForTimeout(3000);
    assert.deepEqual(files(), before, "nothing wrote Gainer again");

    // taken back, it is in both lists, and Ben's window has it as it is
    await row(ada, "Pendulum").focus();
    await ada.keyboard.press("ControlOrMeta+z");
    for (const page of [ada, ben]) await row(page, "Gainer").waitFor();
    await notice.getByText("Ada moved Gainer.mo to the trash.").waitFor({ state: "detached" });

    // and one that another program removed: the row of it opens nothing, makes nothing, and goes
    await row(ben, "Pendulum").click();
    await shows(ben, "Pendulum.mo");
    // his page asks for the folder every few seconds: it hears nothing from here until he has clicked the row, which
    // therefore still stands
    bens.hold();
    fs.rmSync(spare);
    await row(ben, "Spare").click();
    bens.release();
    await ben.locator(".toast", { hasText: "Spare.mo isn't there now" }).waitFor();
    await row(ben, "Spare").waitFor({ state: "detached" });
    assert.ok(!fs.existsSync(spare));
    await shows(ben, "Pendulum.mo");
    for (const { name, errors } of people) assert.deepEqual(errors, [], `${name}'s page`);
  } finally {
    await browser?.close();
    await front?.close();
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
