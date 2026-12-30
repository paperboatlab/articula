// A computer's first start of a shared hub, once, before the scenarios (scripts/test-shared.sh): omc's container is made,
// the examples are fetched, and the page asks omc everything for the first time. On a CI runner that takes longer than a
// page's time-outs allow inside a scenario. The window stays on its splash meanwhile. Says what the page waited for.
import fs from "node:fs";
import { test } from "node:test";
import { launch, tempDir } from "../browser.ts";
import { startFront } from "./front.ts";
import { furutaLab } from "./hub.ts";
import { needs } from "./needs.ts";
import { signIn } from "./people.ts";
import { openText } from "./text.ts";

test("a computer's first start: the page opens, Files lists the hub and a model's text shows", {
  skip: needs("share", "guestRules", "liveRoutes", "liveText"),
  timeout: 300_000,
}, async (t) => {
  const tmp = tempDir("articula-first-");
  let front: Awaited<ReturnType<typeof startFront>> | undefined;
  let browser: Awaited<ReturnType<typeof launch>> | undefined;
  try {
    front = await startFront(furutaLab(tmp));
    browser = await launch();
    const began = Date.now();
    const since = (at: number) => `${((Date.now() - at) / 1000).toFixed(1)} s`;
    const { page } = await signIn(browser, front, "Ada", {
      patience: 90_000,
      watch: (page) =>
        page.on("websocket", (socket) => {
          if (/\/events\b/.test(socket.url())) return; // an event stream is read over a socket too: its text is no answer
          const asked = new Map<number, { what: string; at: number }>();
          socket.on("framesent", ({ payload }) => {
            const { id, op, expr } = JSON.parse(String(payload));
            asked.set(id, { what: expr ?? op, at: Date.now() });
          });
          socket.on("framereceived", ({ payload }) => {
            const question = asked.get(JSON.parse(String(payload)).id);
            if (question && Date.now() - question.at > 1000)
              t.diagnostic(`${question.what}: answered after ${since(question.at)}`);
          });
        }),
    });
    await page.locator('.file-row[data-path$="/Pendulum.mo"]').waitFor();
    t.diagnostic(`Files listed the hub ${since(began)} after the sign-in began`);
    await openText(page, "Pendulum.mo");
    t.diagnostic(`the model's text showed after ${since(began)}`);
  } finally {
    await browser?.close();
    await front?.close();
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
