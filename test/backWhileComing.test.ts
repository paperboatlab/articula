// In a browser: the model that shows, picked again while another is still opening, stays and takes typing at once. The
// built page (npm run build) against tank.ts's stand-in for the server, which answers the other one's opening when the
// test says. Needs a Chrome or Chromium; skipped without it or dist/.
import assert from "node:assert/strict";
import { test } from "node:test";
import type { WebSocketRoute } from "playwright-core";
import { CTRL, dist, launch, skipBuilt } from "./browser.ts";
import { HELD, openTank, reply } from "./tank.ts";

const KEY = CTRL === "Ctrl" ? "Control" : "Meta";
const entry = (name: string) => ({ name, path: `/w/${name}.mo`, kind: "class", classKind: "model", depth: 0 });

test("back on the model that shows while another opens: its text takes typing, and the other doesn't come", {
  skip: skipBuilt,
  timeout: 120_000,
}, async () => {
  const browser = await launch();
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    page.setDefaultTimeout(10_000);
    let socket: WebSocketRoute | undefined;
    let held: number | undefined;
    await openTank(
      page,
      dist,
      (m) => {
        if (m.op === "tree") return { root: "/w", entries: [entry("Pump"), entry("Tank")] };
        if (m.op === "open" && (m as { file?: string }).file === "/w/Pump.mo") {
          held = m.id;
          return HELD;
        }
        return reply(m);
      },
      "",
      (ws) => {
        socket ??= ws;
      },
    );
    await page.getByRole("radio", { name: "Text" }).click();
    const code = page.locator(".stage-text .cm-content");
    await code.getByText("model Tank").waitFor();
    const row = (name: string) => page.locator(`.file-row[data-path="/w/${name}.mo"]`);

    await row("Pump").click();
    await page.locator(".stage-text .code-head").getByText("Pump.mo").waitFor(); // past a moment the view says so
    await row("Tank").click();
    await code.click();
    await page.keyboard.press(`${KEY}+End`);
    await page.keyboard.type("// back");
    assert.match(await code.innerText(), /\/\/ back/);

    socket?.send(
      JSON.stringify({
        id: held,
        ok: true,
        result: { file: "/w/Pump.mo", model: "Pump", workspace: { kind: "folder", root: "/w", name: "w" } },
      }),
    );
    await page.waitForTimeout(1000); // an opening has shown its model well within this
    assert.equal(await page.locator('main.panel.stage[aria-label="Tank"]').count(), 1);
    assert.match(await code.innerText(), /\/\/ back/);
  } finally {
    await browser.close();
  }
});
