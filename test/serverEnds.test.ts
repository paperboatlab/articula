// The server ends when it is told to (articula#672): Ctrl C in its terminal, a closed window, the computer's session
// ending, while a model runs or an export has it run. The model's own program ends with it, so nothing goes on in the
// background. Needs the built page (npm run build), the built server (npm run build:server) and omc; skipped without.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { once } from "node:events";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { serverEnv, skipServer, startServer, tempDir } from "./browser.ts";

const skip = skipServer("serverEnds.test.ts", { omc: true });

// tick by tick until 1e9 s: for far longer than a test waits
const MODEL = `model EndsWithIt
  Real x(start = 1, fixed = true);
  discrete Integer n(start = 0, fixed = true);
equation
  der(x) = -x;
  when sample(0, 0.01) then
    n = pre(n) + 1;
  end when;
end EndsWithIt;
`;
// in a podman machine (a Mac's) the program isn't one of this computer's: then only the server's end is looked at
const goes = () => spawnSync("ps", ["-A", "-o", "comm="], { encoding: "utf8" }).stdout.includes("EndsWithIt");

for (const [what, stage, ask] of [
  ["a model runs", "simulating", { op: "simulate", stop: 1e9 }],
  ["a linear model is exported", "linearizing", { op: "transfer", kind: "linear", out: "it.jl", at: 1e9, job: "1" }],
] as const)
  test(`told to end while ${what}, the server ends, and the model's program with it`, {
    skip,
    timeout: 300_000,
  }, async () => {
    const tmp = tempDir("articula-ends-");
    const work = path.join(tmp, "work"),
      file = path.join(work, "EndsWithIt.mo");
    fs.mkdirSync(work);
    fs.writeFileSync(file, MODEL);
    const { port, process: server } = await startServer(file, serverEnv(tmp));
    const ended = once(server, "exit");
    try {
      const ws = new WebSocket(`ws://127.0.0.1:${port}`);
      await once(ws, "open");
      const running = new Promise<void>((ok, no) => {
        ws.onmessage = (m) => {
          const r = JSON.parse(String(m.data));
          if (r.id === 2 && r.ok !== undefined) no(new Error(`it was answered: ${m.data}`));
          else if (r.id === 1 && r.ok) ws.send(JSON.stringify({ id: 2, model: "EndsWithIt", ...ask }));
          else if (r.id === 2 && r.stage === stage) ok();
        };
      });
      ws.send(JSON.stringify({ id: 1, op: "open", file }));
      await running;
      if (process.platform === "linux") while (!goes()) await new Promise((r) => setTimeout(r, 100));

      server.kill();
      const late = new Promise((r) => setTimeout(r, 15_000, "still there after 15 s").unref());
      assert.deepEqual(await Promise.race([ended, late]), [0, null]);
      assert.equal(goes(), false, "the model's program goes on");
      assert.deepEqual(fs.readdirSync(work), ["EndsWithIt.mo"], "what the export had begun to write");
    } finally {
      server.kill("SIGKILL");
      await ended;
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });
