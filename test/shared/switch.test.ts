// The file a person opened stays open: what the host wrote of the last one, read back into their window a moment later,
// never brings it back. Both orders in which the two can cross are forced, by holding one of the server's replies.
// Needs: the app shared (share/), the server's guest rules, the live routes and live text in the Text view.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import type { Page } from "playwright-core";
import { launch, tempDir } from "../browser.ts";
import { startFront } from "./front.ts";
import { furutaLab } from "./hub.ts";
import { needs } from "./needs.ts";
import { signIn } from "./people.ts";
import { openText, textSeen, typeAfter, until } from "./text.ts";

type Said = { id?: number; op?: string; file?: string; expr?: string; ok?: boolean };

/** The page's socket to the server, where the reply to the next request `next` picks can be held back. */
function holds() {
  let picks: ((request: Said) => boolean) | undefined;
  const hold = {
    /** Sends the held reply on. */
    release: undefined as (() => void) | undefined,
    next(wanted: (request: Said) => boolean) {
      hold.release = undefined;
      picks = wanted;
    },
    watch(page: Page) {
      void page.routeWebSocket(/\/articula\/$/, (socket) => {
        const server = socket.connectToServer();
        let held: number | undefined;
        socket.onMessage((message) => {
          const request: Said = JSON.parse(String(message));
          if (picks?.(request)) {
            held = request.id;
            picks = undefined;
          }
          server.send(message);
        });
        server.onMessage((message) => {
          const reply: Said = JSON.parse(String(message));
          if (held === undefined || reply.id !== held || reply.ok === undefined) return socket.send(message);
          held = undefined;
          hold.release = () => socket.send(message);
        });
      });
    },
  };
  return hold;
}

test("a file opened while the last one is read back stays open", {
  skip: needs("share", "guestRules", "liveRoutes", "liveText"),
  timeout: 180_000,
}, async () => {
  const tmp = tempDir("articula-shared-switch-");
  let front: Awaited<ReturnType<typeof startFront>> | undefined;
  let browser: Awaited<ReturnType<typeof launch>> | undefined;
  try {
    const root = furutaLab(tmp);
    front = await startFront(root);
    browser = await launch();
    const hold = holds();
    const ada = await signIn(browser, front, "Ada", { patience: 60_000, watch: hold.watch });
    const ben = await signIn(browser, front, "Ben", { patience: 60_000 });
    const { page } = ada;
    const shown = () => page.locator(".stage-text .code-head b").textContent();
    const open = async (file: string) => {
      await page.locator(`.file-row[data-path$="/${file}"]`).click();
    };
    /** Ben types in Pendulum, the host writes it and Ada's window has it: her page reads the file back 300 ms after it
     *  hears that it is written, so a second and a half on it has asked for that. */
    const written = async (words: string) => {
      await typeAfter(ben.page, "model Pendulum", words);
      const pendulum = path.join(root, "Pendulum.mo");
      assert.ok(await until(() => fs.readFileSync(pendulum, "utf8").includes(words)), "the host has written it");
      await page.locator(".stage-text .cm-line", { hasText: words }).first().waitFor({ state: "attached" });
      await page.waitForTimeout(1500);
    };
    /** Balance is what the window shows, and goes on showing. */
    const stays = async () => {
      await page.locator(".stage-text .cm-line", { hasText: "model Balance" }).first().waitFor();
      await page.waitForTimeout(2000);
      assert.equal(await shown(), "Balance.mo");
      assert.ok((await textSeen(page)).includes("model Balance"));
    };

    await openText(page, "Pendulum.mo");
    await openText(ben.page, "Pendulum.mo");
    await page.locator(".file-row", { hasText: "Control" }).click();

    // the open is asked for, then the read back: it waits its turn behind the open
    hold.next((r) => r.op === "open" && !!r.file?.endsWith("/Balance.mo"));
    await open("Balance.mo");
    assert.ok(await until(() => !!hold.release), "the open is on its way");
    // nothing is typed into the one that leaves
    await page.locator(".stage-text").getByText("reading…").waitFor();
    assert.equal(await shown(), "Balance.mo");
    assert.equal(await page.locator(".stage-text .cm-content").isVisible(), false);
    await written("// Ben, while Ada opens another");
    hold.release?.();
    await stays();

    // the read back is under way, and a file the window has read before is shown at once
    await open("Pendulum.mo");
    await page.locator(".stage-text .code-head b", { hasText: "Pendulum.mo" }).waitFor();
    await page.waitForTimeout(2000);
    hold.next((r) => r.expr === "getModelInstance(Pendulum)");
    await written("// Ben, while Ada looks on");
    assert.ok(await until(() => !!hold.release), "the read back is on its way");
    await open("Balance.mo");
    await page.locator(".stage-text .code-head b", { hasText: "Balance.mo" }).waitFor();
    hold.release?.();
    await stays();

    assert.deepEqual([...ada.errors, ...ben.errors], []);
  } finally {
    await browser?.close();
    await front?.close();
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
