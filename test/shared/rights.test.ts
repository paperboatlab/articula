// In a shared hub, who may run code is said for each person: Ada may, Ben may only edit. Ben has no way to start code,
// on the page or past it, and what Ben types runs for nobody until somebody who may run code allows it. A share of an
// older Paperboat says nothing about a person, and its one word counts for everybody.
// Needs: the app shared (share/), the server's guest rules, the live routes and live text in the Text view.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import type { Page } from "playwright-core";
import { launch, tempDir } from "../browser.ts";
import { cards, ended } from "../run-cards.ts";
import { startFront } from "./front.ts";
import { furutaLab } from "./hub.ts";
import { needs } from "./needs.ts";
import { access, signIn } from "./people.ts";
import { openText, textSeen, typeAfter, until } from "./text.ts";

const skip = needs("share", "guestRules", "liveRoutes", "liveText");
const WORDS = "The host hasn't let you run code in this hub. Ask the host to allow it.";

// code that could run a program, and a run that takes long enough for another person to try to stop it
const RIG = `model Rig "Reads its rig"
  function reading
    output Integer n;
    external "C" n = system("touch ran") annotation(Include="#include <stdlib.h>");
  end reading;
  Real y[reading() + 1] = {1};
end Rig;
`;
const SLOW = `model Slow "Takes its time"
  function nap
    output Integer n;
    external "C" n = system("sleep 8") annotation(Include="#include <stdlib.h>");
  end nap;
  Integer n(start = 0, fixed = true);
equation
  when time > 0.5 then
    n = nap();
  end when;
end Slow;
`;

const may = (name: string) => (name === "Ada" ? "run" : "edit") as "run" | "edit";

type Answer = { ok: boolean; msg?: string; result?: Record<string, unknown> };

/** What the server answers `request` of this person's page, past the page's keys. */
const asks = (page: Page, request: object) =>
  page.evaluate(
    (request) =>
      new Promise<Answer>((resolve, reject) => {
        const socket = new WebSocket(location.href.replace(/^http/, "ws"));
        socket.onopen = () => socket.send(JSON.stringify({ id: 1, ...request }));
        socket.onclose = () => reject(new Error("the socket closed"));
        socket.onmessage = (e) => {
          const said = JSON.parse(e.data);
          if (said.id !== 1) return;
          socket.onclose = null;
          socket.close();
          resolve(said);
        };
      }),
    request,
  ) as Promise<Answer>;

/** The same, to Articula's own port with the headers the gateway gives a person, and `more` as their browser sends it. */
async function asksBehind(
  behind: { port: number; headers: Record<string, string> },
  request: object,
  more: Record<string, string>,
): Promise<Answer> {
  const socket = new WebSocket(`ws://127.0.0.1:${behind.port}/`, { headers: { ...behind.headers, ...more } } as never);
  try {
    return await new Promise<Answer>((resolve, reject) => {
      socket.onopen = () => socket.send(JSON.stringify({ id: 1, ...request }));
      socket.onclose = () => reject(new Error("the socket closed"));
      socket.onmessage = (e) => {
        const said = JSON.parse(String(e.data));
        if (said.id === 1) resolve(said);
      };
    });
  } finally {
    socket.onclose = null;
    socket.close();
  }
}

/** A hub with code of its own, shared, with `may` as a newer Paperboat says it for each person. */
async function hubWithCode(options: Parameters<typeof startFront>[1]) {
  const tmp = tempDir("articula-shared-rights-");
  const root = furutaLab(tmp);
  fs.writeFileSync(path.join(root, "Rig.mo"), RIG);
  fs.writeFileSync(path.join(root, "Slow.mo"), SLOW);
  let front: Awaited<ReturnType<typeof startFront>> | undefined;
  let browser: Awaited<ReturnType<typeof launch>> | undefined;
  const close = async () => {
    await browser?.close();
    await front?.close();
    fs.rmSync(tmp, { recursive: true, force: true });
  };
  try {
    front = await startFront(root, options);
    browser = await launch();
    return { root, front, browser, close };
  } catch (e) {
    await close();
    throw e;
  }
}

const show = (page: Page, view: "Diagram" | "Text") => page.getByRole("radio", { name: view }).click();
const simulateKey = (page: Page) => page.locator(".notch-full").getByRole("button", { name: "Simulate", exact: true });

test("who may run code is each person's own right, in every window of theirs and past the page", {
  skip,
  timeout: 300_000,
}, async () => {
  const { front, browser, root, close } = await hubWithCode({ may });
  try {
    const ada = await signIn(browser, front, "Ada", { patience: 60_000 });
    const ben = await signIn(browser, front, "Ben", { patience: 60_000 });
    // a second window of Ben's: the same session
    const second = await ben.page.context().newPage();
    second.setDefaultTimeout(60_000);
    await second.goto(front.url);
    for (const [page, run] of [
      [ada.page, true],
      [ben.page, false],
      [second, false],
    ] as const) {
      assert.equal((await access(page)).execute, run);
      assert.deepEqual((await asks(page, { op: "about" })).result?.shared, { execute: run });
    }

    await openText(ada.page, "Rig.mo");
    await show(ada.page, "Diagram");
    const allow = ada.page.locator(".code-notice").getByRole("button", { name: "Allow" });
    await allow.waitFor();
    for (const page of [ben.page, second]) {
      await openText(page, "Rig.mo");
      await show(page, "Diagram");
      const notice = page.locator(".code-notice");
      await notice.getByText(WORDS).waitFor();
      assert.equal(await notice.getByRole("button", { name: "Allow" }).count(), 0);
      assert.equal(await simulateKey(page).isDisabled(), true);
      assert.equal(await simulateKey(page).getAttribute("title"), WORDS);
    }
    const code = (await asks(ada.page, { op: "code" })).result!;
    await allow.click();
    await ada.page.locator(".code-notice").waitFor({ state: "detached" });
    assert.equal(await simulateKey(ada.page).isDisabled(), false);

    // Ben has no way past the page: not the ops, and not by saying of themself what only the share says
    const file = `/${path.basename(root)}/Rig.mo`;
    const refused = [
      { op: "simulate", model: "Rig", file },
      { op: "allow_code", key: code.key },
      { op: "export", model: "Rig", file },
      { op: "transfer", model: "Rig", file, out: `/${path.basename(root)}/Rig.fmu` },
      { op: "generate", model: "Rig", file },
      { op: "runs_remove", model: "Rig", file },
      { op: "run_pin", model: "Rig", file },
      { op: "omc", expr: "getModelInstance(Rig)" },
    ];
    for (const request of refused) {
      const said = await asks(second, request);
      assert.deepEqual([request.op, said.ok, said.msg], [request.op, false, "articula.msg.needs-run"]);
    }
    const claimed = { "X-Articula-May": "run", "X-Paperboat-Person-May": "run" };
    const behind = await asksBehind(front.behind("Ben"), { op: "simulate", model: "Rig", file }, claimed);
    assert.deepEqual([behind.ok, behind.msg], [false, "articula.msg.needs-run"]);
    assert.deepEqual((await asksBehind(front.behind("Ben"), { op: "about" }, claimed)).result?.shared, {
      execute: false,
    });

    // nor to stop what Ada runs
    await openText(ada.page, "Slow.mo");
    // Rig's text shows until Slow's is there, and Ctrl R would run Rig
    assert.ok(await until(async () => (await textSeen(ada.page)).includes("model Slow"), 60_000), "Slow's text");
    await show(ada.page, "Diagram");
    await ada.page.keyboard.press("ControlOrMeta+r");
    await ada.page.locator(".notch-full").getByRole("button", { name: "Stop", exact: true }).waitFor();
    assert.deepEqual((await asks(ben.page, { op: "cancel", run: 1 })).result, { stopped: 0 });
    await ended(ada.page, 1, 120_000);
    await ada.page.getByRole("region", { name: "Run 1", exact: true }).waitFor();
    assert.deepEqual([...ada.errors, ...ben.errors], []);
  } finally {
    await close();
  }
});

test("what somebody who may only edit types runs for nobody until somebody who may run code allows it", {
  skip,
  timeout: 300_000,
}, async () => {
  const { front, browser, root, close } = await hubWithCode({ may });
  try {
    const ada = await signIn(browser, front, "Ada", { patience: 60_000 });
    const ben = await signIn(browser, front, "Ben", { patience: 60_000 });
    const file = path.join(root, "Rig.mo");
    const notice = ada.page.locator(".code-notice");
    const allow = notice.getByRole("button", { name: "Allow" });
    const held = async () => (await asks(ada.page, { op: "code" })).result!.held;
    const typed = async (words: string) => {
      assert.ok(await until(() => fs.readFileSync(file, "utf8").includes(words)), `${words} reaches the file`);
    };
    const adaTypes = async (words: string) => {
      await show(ada.page, "Text");
      await typeAfter(ada.page, "Real y", words);
      await typed(words);
      await show(ada.page, "Diagram"); // it reads the class again: a refusal brings the notice
      await ada.page.waitForTimeout(3000);
    };

    await openText(ada.page, "Rig.mo");
    await show(ada.page, "Diagram");
    await allow.click();
    await notice.waitFor({ state: "detached" });
    await adaTypes("// typed by Ada");
    assert.equal(await held(), false);
    assert.equal(await notice.count(), 0, "what somebody who may run code types holds nothing back");

    await openText(ben.page, "Rig.mo");
    assert.ok(await until(async () => (await textSeen(ben.page)).includes("typed by Ada")));
    await typeAfter(ben.page, "Real y", "// typed by Ben");
    await typed("// typed by Ben");
    await allow.waitFor();
    await notice.getByText("The code you allowed has changed.").waitFor();
    assert.equal(await held(), true);
    // nor after Ada typed on over it
    await adaTypes("// and by Ada again");
    assert.equal(await held(), true);
    // a press on Simulate doesn't allow it either: the run is refused, and Allow stays
    await ada.page.keyboard.press("ControlOrMeta+r");
    await ada.page.getByText("Simulating Rig failed").first().waitFor();
    assert.deepEqual(await cards(ada.page), []);
    assert.equal(await held(), true);
    await allow.click();
    await notice.waitFor({ state: "detached" });
    await ada.page.keyboard.press("ControlOrMeta+r");
    await ended(ada.page, 1, 120_000);
    await adaTypes("// Ada, after allowing");
    assert.equal(await held(), false);
    assert.equal(await notice.count(), 0);
    assert.deepEqual([...ada.errors, ...ben.errors], []);
  } finally {
    await close();
  }
});

test("a share of an older Paperboat says nothing about a person: its one word counts for everybody", {
  skip,
  timeout: 180_000,
}, async () => {
  for (const execute of [false, true]) {
    const { front, browser, close } = await hubWithCode({ execute });
    try {
      for (const name of ["Ada", "Ben"]) {
        const { page } = await signIn(browser, front, name, { patience: 60_000 });
        assert.equal((await access(page)).execute, execute);
        assert.deepEqual((await asks(page, { op: "about" })).result?.shared, { execute });
      }
      // and it says to a newer Paperboat that it goes by each person's right
      const nobody = await fetch(`http://127.0.0.1:${front.behind("Ada").port}/access`);
      assert.deepEqual([nobody.status, nobody.headers.get("x-paperboat-rights")], [401, "1"]);
    } finally {
      await close();
    }
  }
});
