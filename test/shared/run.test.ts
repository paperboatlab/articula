// A hub whose code can run a program, shared with running code on. A guest has the notice with Allow; what they type in
// the live text keeps what they allowed; a change from outside asks again. Nothing of it is written for the host.
// And two people at two files that each have a model of one name: each has the run and the check of their own file.
// Needs: the app shared (share/), the server's guest rules, the live routes and live text in the Text view.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import type { Page } from "playwright-core";
import { launch, tempDir } from "../browser.ts";
import { cards, ended, openPlotVars } from "../run-cards.ts";
import { startFront } from "./front.ts";
import { furutaLab } from "./hub.ts";
import { needs } from "./needs.ts";
import { signIn } from "./people.ts";
import { openText, textSeen, typeAfter, until } from "./text.ts";

// were it run, it would make one empty file
const RIG = `model Rig "Reads its rig"
  function reading
    output Integer n;
    external "C" n = system("touch ran") annotation(Include="#include <stdlib.h>");
  end reading;
  Real y[reading() + 1] = {1};
end Rig;
`;

/** What this computer itself has allowed, as kept for its owner. */
function hostAllowed() {
  // PAPERBOAT_HOME is the sandbox's: the scenarios run in one (startFront refuses otherwise)
  const file = path.join(process.env.PAPERBOAT_HOME ?? "", "articula/allowed-code.txt");
  return fs.existsSync(file) ? fs.readFileSync(file, "utf8") : "";
}

test("a guest who may run code allows it for the share, and typing in the live text keeps it", {
  skip: needs("share", "guestRules", "liveRoutes", "liveText"),
  timeout: 180_000,
}, async () => {
  const tmp = tempDir("articula-shared-run-");
  const root = furutaLab(tmp);
  const file = path.join(root, "Rig.mo");
  fs.writeFileSync(file, RIG);
  const before = hostAllowed();
  let front: Awaited<ReturnType<typeof startFront>> | undefined;
  let browser: Awaited<ReturnType<typeof launch>> | undefined;
  try {
    front = await startFront(root, { execute: true });
    browser = await launch();
    const { page, errors } = await signIn(browser, front, "Ada", { patience: 60_000 });
    const notice = page.locator(".code-notice");
    const diagram = () => page.getByRole("radio", { name: "Diagram" }).click();
    const text = () => page.getByRole("radio", { name: "Text" }).click();

    await openText(page, "Rig.mo");
    await diagram();
    await notice.getByRole("button", { name: "Allow" }).click();
    await notice.waitFor({ state: "detached" });

    await text();
    await typeAfter(page, "Real y", "// typed by Ada");
    assert.ok(await until(() => fs.readFileSync(file, "utf8").includes("// typed by Ada")), "typing reaches the file");
    assert.equal(fs.readFileSync(file, "utf8"), await textSeen(page));
    // the diagram reads the class again: a refusal would bring the notice back
    await diagram();
    await page.waitForTimeout(5000);
    assert.equal(await notice.count(), 0, "what was typed here holds nothing back");

    // the control: the same kind of line from another program does
    fs.writeFileSync(file, fs.readFileSync(file, "utf8").replace("// typed by Ada", "// written outside"));
    await notice.getByRole("button", { name: "Allow" }).waitFor();

    assert.equal(hostAllowed(), before, "nothing is kept for the host");
    assert.equal(fs.existsSync(path.join(root, "ran")), false);
    assert.deepEqual(errors, []);
  } finally {
    await browser?.close();
    await front?.close();
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

/** A tank of the area `A` that empties: from 1 to (1 - 1 / (2 A))² in a second. */
const tank = (A: number) => `model Tank
  parameter Real A = ${A} "area";
  Real h(start = 1, fixed = true) "level";
equation
  A * der(h) = -sqrt(h);
end Tank;
`;

test("two people at two files' models of one name each see their own file's run", {
  skip: needs("share", "guestRules", "liveRoutes", "liveText"),
  timeout: 300_000,
}, async () => {
  const tmp = tempDir("articula-shared-tanks-");
  const root = furutaLab(tmp);
  for (const [folder, A] of [["one", 2] as const, ["two", 5] as const]) {
    fs.mkdirSync(path.join(root, folder));
    fs.writeFileSync(path.join(root, folder, "Tank.mo"), tank(A));
  }
  let front: Awaited<ReturnType<typeof startFront>> | undefined;
  let browser: Awaited<ReturnType<typeof launch>> | undefined;
  try {
    front = await startFront(root, { execute: true });
    browser = await launch();
    const ada = await signIn(browser, front, "Ada", { patience: 60_000 });
    const ben = await signIn(browser, front, "Ben", { patience: 60_000 });
    const open = async ({ page }: typeof ada, folder: string, A: number) => {
      await page.locator(`.file-row[data-path$="/${folder}"]`).click();
      await openText(page, `${folder}/Tank.mo`);
      // the window opened a model on its own as it started: its text shows until this one's is there
      assert.ok(await until(async () => (await textSeen(page)).includes(`A = ${A} `), 60_000), `${folder}'s text`);
      await page.getByRole("radio", { name: "Diagram" }).click();
    };
    const level = async ({ page }: typeof ada) => {
      const picker = await openPlotVars(page);
      return picker.locator(".var", { hasText: /^h/ }).locator(".vv");
    };
    const run = async (who: typeof ada) => {
      await who.page.keyboard.press("ControlOrMeta+r");
      await ended(who.page, 1, 120_000);
      await who.page.getByRole("region", { name: "Run 1", exact: true }).waitFor();
      return (await level(who)).innerText();
    };
    await open(ada, "one", 2);
    await open(ben, "two", 5); // the one OpenModelica has from here on

    assert.equal(await run(ada), "0.5625");
    await ben.page.waitForTimeout(2000);
    assert.deepEqual(await cards(ben.page), [], "Ada's run at Ben's file");
    assert.equal(await run(ben), "0.81");
    await ada.page.waitForTimeout(2000);
    assert.equal(await (await level(ada)).innerText(), "0.5625", "Ben's run at Ada's file");

    // Ada's file changes while OpenModelica has Ben's class: what she sees is read from hers
    await ada.page.getByRole("radio", { name: "Text" }).click();
    await typeAfter(ada.page, "Real h", "Real twice = 2 * h;");
    const file = path.join(root, "one/Tank.mo");
    assert.ok(await until(() => fs.readFileSync(file, "utf8").includes("twice")), "typing reaches the file");
    await ada.page.getByRole("radio", { name: "Diagram" }).click();
    await ada.page.waitForTimeout(3000);
    const amplitude = ada.page.getByRole("textbox", { name: "A", exact: true });
    const theirs = async () => (await amplitude.inputValue()) === "2";
    assert.ok(await until(theirs, 30_000), "Ada's window has the model's A");
    assert.equal(fs.readFileSync(path.join(root, "two/Tank.mo"), "utf8"), tank(5));
    assert.deepEqual([...ada.errors, ...ben.errors], []);
  } finally {
    await browser?.close();
    await front?.close();
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

// takes ten minutes if nothing ends it, and little of the computer meanwhile
const LONG = `model Long "Takes ten minutes"
  function nap
    output Integer n;
    external "C" n = system("sleep 1") annotation(Include="#include <stdlib.h>");
  end nap;
  Integer n(start = 0, fixed = true);
equation
  when sample(0, 1) then
    n = nap();
  end when;
end Long;
`;

test("a simulation ends with the session of the person who started it", {
  skip: needs("share", "guestRules"),
  timeout: 420_000,
}, async () => {
  const tmp = tempDir("articula-shared-ends-");
  const root = furutaLab(tmp);
  fs.writeFileSync(path.join(root, "Long.mo"), LONG);
  const file = `/${path.basename(root)}/Long.mo`;
  let front: Awaited<ReturnType<typeof startFront>> | undefined;
  let browser: Awaited<ReturnType<typeof launch>> | undefined;
  const sockets: WebSocket[] = [];
  try {
    front = await startFront(root, { execute: true });
    browser = await launch();
    /** A socket of `name`'s, past their page: what the server answers and tells it. */
    const socket = async (name: string, hears: (said: { op?: string; run?: Run }) => void) => {
      const { port, headers } = front!.behind(name);
      const ws = new WebSocket(`ws://127.0.0.1:${port}/`, { headers } as never);
      sockets.push(ws);
      ws.onmessage = (e) => hears(JSON.parse(String(e.data)));
      await new Promise((resolve, reject) => {
        ws.onopen = resolve;
        ws.onerror = reject;
      });
      return ws;
    };
    type Run = { n: number; stage: string };
    await signIn(browser, front, "Ben", { patience: 60_000 });
    let run: Run | undefined; // the hub's run, as Ben's window hears it
    await socket("Ben", (said) => {
      if (said.op === "run") run = said.run;
    });
    const ways: [name: string, ends: (page: Page) => unknown][] = [
      ["Ada", (page) => page.evaluate(() => fetch("/h/furuta/auth/sign-out", { method: "POST", redirect: "manual" }))],
      ["Cleo", () => front!.takeOut("Cleo", "Ben")],
      ["Dora", () => front!.say("Dora", "edit")],
    ];
    for (const [i, [name, ends]] of ways.entries()) {
      const { page } = await signIn(browser, front, name, { patience: 60_000 });
      const theirs = await socket(name, () => {});
      theirs.send(JSON.stringify({ id: 1, op: "simulate", model: "Long", from: file, stop: 600 }));
      const stands = (stage: string) => until(() => run?.n === i + 1 && run.stage === stage, 120_000);
      assert.ok(await stands("simulating"), `${name}'s run goes: ${JSON.stringify(run)}`);
      await ends(page);
      assert.ok(await stands("cancelled"), `${name}'s run has ended: ${JSON.stringify(run)}`);
    }
  } finally {
    for (const ws of sockets) ws.close();
    await browser?.close();
    await front?.close();
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
