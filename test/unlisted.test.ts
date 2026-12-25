// End to end in a browser: a Modelica file in a plain hub folder opens both by ?open= (Open in Articula)
// and by its Files row. Station actions use the model's kind. Needs the built page (npm run build), the built server
// (npm run build:server), omc (paperboat's omc runtime) and a Chrome or Chromium; skipped without.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { skipServer, startApp, tempDir } from "./browser.ts";

const skip = skipServer("unlisted.test.ts", { omc: true });

const TONE = `model ToneFilter
  parameter Real tone_hz = 800;
  Modelica.Blocks.Interfaces.RealInput u;
  Modelica.Blocks.Interfaces.RealOutput y;
  Real x(start = 0, fixed = true);
equation
  der(x) = 2*3.14159*tone_hz*(u - x);
  y = x;
end ToneFilter;
`;

test("a model in a hub's plain folder opens natively and offers station actions", {
  skip,
  timeout: 300_000,
}, async () => {
  const tmp = tempDir("articula-unlisted-");
  const work = path.join(tmp, "hub");
  fs.mkdirSync(path.join(work, "pedal"), { recursive: true });
  fs.writeFileSync(path.join(work, "pedal", "ToneFilter.mo"), TONE);
  // what a window with nothing named opens first, so that the other one is opened by its row
  fs.writeFileSync(path.join(work, "Amp.mo"), "model Amp\n  Real x = 1;\nend Amp;\n");
  const { page, url, close } = await startApp(work, tmp, { go: false });
  let otherFiles: "preview" | "app" = "preview";
  try {
    // Keep each window's preference local to this test. All Modelica and tree calls use the real server.
    await page.routeWebSocket(url.replace("http:", "ws:"), (socket) => {
      const server = socket.connectToServer();
      socket.onMessage((raw) => {
        const request = JSON.parse(String(raw));
        // the first run's offer of the standard library is a modal dialog, and whether it comes depends on what this
        // computer has installed: none here
        if (request.op === "packages" && request.action === "msl-offer")
          return socket.send(JSON.stringify({ id: request.id, ok: true, result: { offer: "" } }));
        if (request.op !== "settings") return server.send(raw);
        socket.send(
          JSON.stringify({
            id: request.id,
            ok: true,
            result: { version: 1, rev: 1, otherFiles, "moved.articula.toml": true },
          }),
        );
      });
    });
    await page.goto(`${url}?open=pedal/ToneFilter.mo`);
    await page.locator(".notch-peek").getByText("balanced").waitFor({ timeout: 180_000 });
    // ⋯: the station's items on, not "only a model or a block can be exported"
    await page.keyboard.press("ControlOrMeta+.");
    await page.locator('.notch-full button[aria-label^="More: Export"]').click();
    for (const name of [/^Export station/, /^Start in Simplicial/]) {
      const item = page.getByRole("menuitem", { name });
      await item.waitFor();
      assert.notEqual(await item.getAttribute("aria-disabled"), "true", `${name} on`);
    }
    assert.doesNotMatch(
      await page.getByRole("menu", { name: "Station and check" }).innerText(),
      /only a model or a block/,
    );
    await page.keyboard.press("Escape");

    const tree = page.getByRole("tree", { name: "Workspace" });
    const model = page.locator('main[aria-label="ToneFilter"]');
    for (const [mode, label] of [
      ["preview", "Preview first"],
      ["app", "Straight to the app"],
    ] as const) {
      otherFiles = mode;
      await page.goto(url);
      await tree.waitFor();
      await page.keyboard.press("ControlOrMeta+Comma");
      const selected = page.getByRole("radio", { name: label });
      await selected.waitFor();
      assert.equal(await selected.getAttribute("aria-checked"), "true");
      await page.keyboard.press("Escape");
      const folder = tree.getByRole("treeitem", { name: "pedal" });
      await folder.waitFor();
      await page.locator('main[aria-label="Amp"]').waitFor({ timeout: 60_000 });
      if ((await folder.getAttribute("aria-expanded")) === "false") await folder.click();
      await tree.getByRole("treeitem", { name: "ToneFilter.mo" }).click();
      await model.waitFor();
      assert.equal(await page.locator(".pb-preview").count(), 0);
    }

    fs.rmSync(path.join(work, "pedal"), { recursive: true });
    fs.rmSync(path.join(work, "Amp.mo"));
    await page.goto(url);
    await page.getByText(/^No \.mo files here yet/).waitFor();
  } finally {
    await close();
  }
});
