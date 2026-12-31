// End to end in a browser (articula#651): an export that takes minutes is stopped with the key that started it. Stop
// says so, leaves the file that was there before, and the next export and a simulation work at once; the dialog closed
// and opened again still has the Stop of the export that goes. Needs the built page (npm run build), the built server
// (npm run build:server), omc with the MSL and a Chrome or Chromium. Skipped without any of them.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { shot, skipServer, startApp, tempDir } from "./browser.ts";
import { ended } from "./run-cards.ts";

const skip = skipServer("exportStop.test.ts", { omc: true });

// linearised at a late time, it is simulated until there, tick by tick: for far longer than a test waits
const MODEL = `model Slow
  Real x(start = 1, fixed = true);
  discrete Integer n(start = 0, fixed = true);
equation
  der(x) = -x;
  when sample(0, 0.01) then
    n = pre(n) + 1;
  end when;
end Slow;
`;

test("Stop ends an export, and the next one works at once", { skip, timeout: 600_000 }, async () => {
  const tmp = tempDir("articula-export-stop-");
  const work = path.join(tmp, "work"),
    there = path.join(work, "out/Slow-lin.jl");
  fs.mkdirSync(path.dirname(there), { recursive: true });
  fs.writeFileSync(path.join(work, "Slow.mo"), MODEL);
  fs.writeFileSync(there, "from before\n");
  const { page, close } = await startApp(path.join(work, "Slow.mo"), tmp);
  try {
    await page.waitForFunction(() => document.querySelector(".notch-peek")?.textContent === "balanced", null, {
      timeout: 180_000,
    });
    const dialog = page.getByRole("dialog", { name: "Export" }),
      key = (name: string) => dialog.getByRole("button", { name }),
      at = dialog.getByRole("textbox", { name: "At", exact: true });
    const open = async () => {
      await page.keyboard.press("Control+e");
      await dialog.waitFor();
    };
    await open();
    await dialog.getByRole("option", { name: /^Linear model/ }).click();
    await at.fill("1e9");
    await key("Export linear model").click();
    await page.getByRole("button", { name: "Replace" }).click();
    await key("Stop").waitFor();
    await dialog.getByText("Linearizing…").waitFor({ timeout: 60_000 });
    await shot(page, "export-running");

    // closed, it goes on; opened again, it can still be stopped
    await page.keyboard.press("Escape");
    await dialog.waitFor({ state: "hidden" });
    await open();
    await key("Stop").click();
    await page.locator(".toast", { hasText: "Export stopped" }).waitFor({ timeout: 60_000 });
    await key("Export linear model").waitFor();
    await shot(page, "export-stopped");
    assert.equal(fs.readFileSync(there, "utf8"), "from before\n");

    // at once: the same export at the start, then a simulation
    await at.fill("0");
    await key("Export linear model").click();
    await page.getByRole("button", { name: "Replace" }).click();
    await dialog.waitFor({ state: "hidden", timeout: 120_000 });
    assert.match(fs.readFileSync(there, "utf8"), /local A = /);
    await page.keyboard.press("Control+r");
    await ended(page, 1);
  } finally {
    await close();
  }
});

test("Stop ends a station export that is still saving the model", { skip, timeout: 600_000 }, async () => {
  const tmp = tempDir("articula-export-stop-saving-");
  const file = path.join(tmp, "work", "Held.mo");
  fs.mkdirSync(path.dirname(file));
  fs.writeFileSync(file, "model Held\n  parameter Real k = 1;\n  Real x = k*time;\nend Held;\n");
  const { page, url, close } = await startApp(file, tmp, { go: false });
  try {
    // the save never reaches the server, so it is never answered
    const asked: string[] = [];
    await page.routeWebSocket(/.*/, (ws) => {
      const server = ws.connectToServer();
      ws.onMessage((m) => {
        const { op } = JSON.parse(String(m));
        asked.push(op);
        if (op !== "save") server.send(m);
      });
      server.onMessage((m) => ws.send(m));
    });
    await page.goto(url);
    await page.waitForFunction(() => document.querySelector(".notch-peek")?.textContent === "balanced", null, {
      timeout: 180_000,
    });
    const dialog = page.getByRole("dialog", { name: "Export" });
    await page.keyboard.press("Control+e");
    await dialog.getByRole("option", { name: /^Station/ }).click();
    await dialog.getByRole("checkbox", { name: "k", exact: true }).click();
    await page.waitForTimeout(3000); // the tick is in the model: the export has something to save
    await dialog.getByRole("button", { name: "Export station" }).click();
    for (let i = 0; i < 100 && !asked.includes("save"); i++) await page.waitForTimeout(100);
    assert.ok(asked.includes("save"), asked.join(" "));
    await dialog.getByRole("button", { name: "Stop" }).click();
    await page.locator(".toast", { hasText: "Export stopped" }).waitFor({ timeout: 30_000 });
    await dialog.getByRole("button", { name: "Export station" }).waitFor();
    assert.ok(!asked.includes("transfer"), "no station was asked for");
  } finally {
    await close();
  }
});
