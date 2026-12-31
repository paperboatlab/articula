// End to end in a browser (articula#653): a run dragged out of the Simulate panel is written beside the model as a Board
// and a copy of its curves; the Board shows what another program changed in its file, and draws the run still after the
// server, which holds the runs, was started again. Needs the built page (npm run build), the built server
// (npm run build:server), omc (paperboat's omc runtime) and a Chrome or Chromium: set CHROME, or have one where Linux
// keeps it. Skipped without any of them.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { serverEnv, shot, skipServer, startApp, startServer, tempDir } from "./browser.ts";
import { openNotch } from "./notch-open.ts";
import { ended } from "./run-cards.ts";

const skip = skipServer("boardFolder.test.ts", { omc: true });

const MODEL = `model Decay
  parameter Real k = 2 "the rate";
  Real x(start = 1, fixed = true);
equation
  der(x) = -k * x;
end Decay;
`;

test("a run on a Board is kept in the folder: its file follows both ways, and it draws without the server's runs", {
  skip,
  timeout: 300_000,
}, async () => {
  const tmp = tempDir("articula-board-"),
    work = path.join(tmp, "work"),
    file = path.join(work, "Decay.mo"),
    boards = path.join(work, ".articula", "boards");
  fs.mkdirSync(work);
  fs.writeFileSync(file, MODEL);
  const { page, port, url, process: first, close } = await startApp(file, tmp, { go: false });
  // a sandbox has no Modelica library package: "Not now" to its offer
  const ws = new WebSocket(`ws://127.0.0.1:${port}`);
  await new Promise((ok, no) => ((ws.onopen = ok), (ws.onerror = no)));
  await new Promise((ok) => {
    ws.onmessage = (m) => JSON.parse(String(m.data)).id === 1 && ok(undefined);
    ws.send(JSON.stringify({ id: 1, op: "packages", action: "msl-answer", answer: "not-now" }));
  });
  ws.close();
  await page.goto(url);
  let second: Awaited<ReturnType<typeof startServer>> | undefined;
  const balanced = () =>
    page.waitForFunction(() => document.querySelector(".notch-peek")?.textContent === "balanced", null, {
      timeout: 180_000,
    });
  const board = page.locator(".board-layer-board"),
    card = board.locator(".board-cell", { hasText: "Run 1" });
  try {
    await balanced();
    await openNotch(page);
    await page.locator(".notch-full").getByRole("button", { name: "Simulate", exact: true }).click();
    await ended(page, 1);

    await page.locator(".run-list .pb-picture-card-face", { hasText: "Run 1" }).hover();
    await page.mouse.down();
    await page.mouse.move(600, 400, { steps: 6 });
    await board.locator(".board-tabs-drop").waitFor();
    await page.mouse.move(300, 300, { steps: 4 });
    await page.mouse.up();
    await page.locator(".toast", { hasText: "Run 1 added to Board 1" }).waitFor();
    assert.equal(await page.locator("[data-board]").count(), 0, "the model shows again");
    const all = () => (fs.existsSync(boards) ? (fs.readdirSync(boards, { recursive: true }) as string[]) : []);
    const until = async (is: () => boolean) => {
      for (let i = 0; !is(); i++) {
        assert.ok(i < 100, `written in 10 s: ${all().join(", ")}`);
        await page.waitForTimeout(100);
      }
    };
    await until(() => all().some((f) => f.endsWith(".toml")) && all().some((f) => f.endsWith(".json")));
    const toml = path.join(boards, all().find((f) => f.endsWith(".toml"))!);
    assert.match(fs.readFileSync(toml, "utf8"), /kind = "run"\n/);
    assert.equal(fs.readFileSync(file, "utf8"), MODEL);

    // Alt B shows it; a name given in the file by another program is the Board's
    const name = page.locator("[data-board] .board-head");
    await page.keyboard.press("Alt+b");
    await name.getByText("Board 1", { exact: true }).waitFor();
    await card.locator(".pb-results canvas").waitFor();
    fs.writeFileSync(toml, fs.readFileSync(toml, "utf8").replace('name = "Board 1"', 'name = "Slower decay"'));
    await name.getByText("Slower decay", { exact: true }).waitFor();
    await shot(page, "board-folder");

    // the runs are the server's; started again it has none, and the card draws what is kept beside the Board
    const stopped = new Promise((ok) => first.once("exit", ok));
    first.kill();
    await stopped;
    second = await startServer(file, serverEnv(tmp), { port });
    await page.reload();
    await balanced();
    assert.equal(await page.locator(".run-list .pb-picture-card").count(), 0);
    await page.keyboard.press("Alt+b");
    await name.getByText("Slower decay", { exact: true }).waitFor();
    await card.locator(".pb-results canvas").waitFor();
  } finally {
    second?.process.kill();
    await close();
  }
});
