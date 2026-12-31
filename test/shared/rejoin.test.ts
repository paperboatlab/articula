// A connection that drops and comes back: the page finds the same server again and asks again for what it shows. A
// request that was on its way fails and isn't sent twice; a run that ended meanwhile gives its result, or says nothing.
// Needs: the app shared (share/), the server's guest rules, live text, and shared runs.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { type TestContext, test } from "node:test";
import type { Page } from "playwright-core";
import { cards, ended } from "../run-cards.ts";
import { type Front, startFront } from "./front.ts";
import { needs } from "./needs.ts";
import { threeInAHub } from "./room.ts";
import { openText, typeAfter, until } from "./text.ts";

const skip = needs("share", "guestRules", "liveRoutes", "liveText");

const simulate = (page: Page) => page.evaluate(() => void window.dispatchEvent(new Event("articula:simulate")));
const stopKey = (page: Page) => page.getByRole("button", { name: "Stop", exact: true }).first();
/** The run `n` of the pendulum came to its end, and is the newest here. */
const completes = async (page: Page, n: number, what: string) => {
  await ended(page, n, 90_000).catch(() => undefined);
  const [newest] = await cards(page);
  assert.match(newest ?? "no run", new RegExp(`^Run ${n}( · (Ada|Ben))?$`), what);
};
const offline = (page: Page, off: boolean) => page.context().setOffline(off);
const banner = (page: Page) => page.getByRole("status").filter({ hasText: "No connection · You can keep typing" });

/** Three in the hub, running code allowed, all on the pendulum. The hub closes as `t` ends, however it ends: a case
 *  past its time limit runs its `after` but never a `finally`, and what it left open would keep the run alive. */
async function threeOnThePendulum(t: TestContext) {
  const hub = await threeInAHub({ execute: true });
  t.after(() => hub.close());
  await Promise.all(
    hub.people.map(async ({ page }) => {
      // the page's socket is kept, so that it can be closed under it, and what it asks to run is counted
      await page.evaluate(() => {
        const send = WebSocket.prototype.send;
        WebSocket.prototype.send = function (data) {
          // the page's own line: what it asks aside, on a socket of its own for each, has the number 0 (src/omc/omc.ts)
          if (this.url.endsWith("/articula/") && JSON.parse(String(data)).id !== 0)
            Object.assign(window, { line: this });
          const page = window as unknown as { asked?: number };
          if (String(data).includes('"op":"simulate"')) page.asked = (page.asked ?? 0) + 1;
          send.call(this, data);
        };
      });
      await openText(page, "Pendulum.mo");
    }),
  );
  return hub;
}

test("off and on again, or a closed socket: the files are read again and Simulate answers", {
  skip,
  timeout: 240_000,
}, async (t) => {
  const hub = await threeOnThePendulum(t);
  const [ada] = hub.people;
  const row = (file: string) => ada.page.locator(`.file-row[data-path$="/${file}"]`);
  await offline(ada.page, true);
  await banner(ada.page).waitFor();
  fs.writeFileSync(path.join(hub.root, "Arm.mo"), "model Arm\nend Arm;\n");
  await offline(ada.page, false);
  await banner(ada.page).waitFor({ state: "detached" });
  await row("Arm.mo").waitFor({ timeout: 30_000 });
  assert.equal(await ada.page.getByText("OpenModelica stopped").count(), 0);

  fs.writeFileSync(path.join(hub.root, "Base.mo"), "model Base\nend Base;\n");
  await ada.page.evaluate(() => (window as unknown as { line: WebSocket }).line.close());
  await row("Base.mo").waitFor({ timeout: 30_000 });

  await simulate(ada.page);
  await completes(ada.page, 1, "Simulate after two drops");
  assert.deepEqual(ada.errors, []);
});

/** Ada signs in again in another tab, and is back in this one. */
async function signInElsewhere(page: Page, front: Front) {
  const other = await page.context().newPage();
  await other.goto(front.url);
  await other.locator("input[name=name]").fill("Ada");
  await other.locator("input[name=code]").fill(front.code);
  await other.locator("input[name=code]").press("Enter");
  await other.locator(".file-row").first().waitFor();
  await other.close();
  await page.bringToFront();
  await page.evaluate(() => window.dispatchEvent(new Event("focus"))); // headless, a page always has it
}

// signed out in another tab, or the hub shared again since: the front knows the page's cookie no more
test("a page that the hub lets in no more says so on the diagram, in place of a lost connection", {
  skip,
  timeout: 120_000,
}, async (t) => {
  const hub = await threeInAHub();
  t.after(() => hub.close());
  const [{ page, errors }] = hub.people;
  await page.locator('.file-row[data-path$="/Pendulum.mo"]').click();
  await page.locator(".stage-text, .react-flow__pane").first().waitFor();
  await page.getByRole("radio", { name: "Diagram" }).click();
  await page.evaluate(() => fetch("../auth/sign-out", { method: "POST" }));
  const says = page.getByRole("status").filter({ hasText: "Access ended. Copy what you need, then sign in again." });
  await says.waitFor({ timeout: 20_000 });
  assert.equal(await banner(page).count(), 0, "and not that typing goes on");
  assert.equal(await page.getByRole("button", { name: "Try now" }).count(), 0);
  // the window every app shows, with the key back in; closed, what is behind it stays to be read and copied
  const dialog = page.getByRole("dialog", { name: "Access ended" });
  await dialog.getByRole("button", { name: "Sign in, in a new tab" }).waitFor();
  await dialog.getByRole("button", { name: "Close", exact: true }).click();
  await dialog.waitFor({ state: "detached" });
  // the text says the same, and takes no more
  await page.getByRole("radio", { name: "Text" }).click();
  await page.locator(".stage-text").getByText("Access ended.").waitFor({ timeout: 20_000 });
  assert.deepEqual(errors, []);
});

// the host removes a person whose page is open, and their stream stays: the page must not ask to join without pause
test("a page whose joins are refused asks at one pace", { skip, timeout: 120_000 }, async (t) => {
  const hub = await threeInAHub();
  t.after(() => hub.close());
  const [{ page, errors }] = hub.people;
  await openText(page, "Pendulum.mo");
  let asked = 0;
  await page.route("**/live/join", (route) => {
    asked++;
    return route.fulfill({ status: 401, contentType: "application/json", body: "{}" });
  });
  // each time the stream is back, the page joins
  for (let i = 0; i < 10; i++) {
    await page.evaluate(() => {
      window.dispatchEvent(new Event("offline"));
      window.dispatchEvent(new Event("online"));
    });
    await page.waitForTimeout(250);
  }
  await page.waitForTimeout(2000);
  const before = asked;
  await page.waitForTimeout(5000);
  assert.ok(asked - before <= 12, `${asked - before} joins in 5 s`);
  assert.deepEqual(errors, []);
});

test("somebody the host takes out reads who did it, in the kit's words", { skip, timeout: 120_000 }, async (t) => {
  const hub = await threeInAHub();
  t.after(() => hub.close());
  const [{ page, errors }, ben] = hub.people;
  await openText(page, "Pendulum.mo");
  await openText(ben.page, "Pendulum.mo");
  hub.front.takeOut("Ada", "Noor");
  const dialog = page.getByRole("dialog", { name: "Taken out of this hub" });
  await dialog.getByText("Noor has taken you out of this hub.").waitFor({ timeout: 20_000 });
  // F1 on it opens the page on a shared hub's access, not the one on Articula stopped
  assert.equal(await dialog.getAttribute("data-help"), "articula.dialog.access-ended");
  const help = JSON.parse(fs.readFileSync(new URL("../../dist/docs/reader/help.json", import.meta.url), "utf8")).help;
  assert.equal(help["articula.dialog.access-ended"], "guides/share/work-in-a-shared-hub#troubleshooting");
  await dialog.getByText("To come back, ask for a new invitation.").waitFor();
  await page.keyboard.press("Escape");
  await dialog.waitFor({ state: "detached" });
  // behind it the same is said, over the page and in the text, which stays to be copied
  await page.locator(".stage-text [role=status]", { hasText: "Noor has taken you out of this hub." }).waitFor();
  assert.equal(await page.getByText("sign in again").count(), 0, "signing in brings them back no more");
  await page.locator(".stage-text .cm-line", { hasText: "model Pendulum" }).waitFor();
  assert.equal(await ben.page.getByText("taken you out").count(), 0);
  assert.deepEqual([...errors, ...ben.errors], []);
});

test("signed out and in again in another tab: back in the page, the text goes on", {
  skip,
  timeout: 120_000,
}, async (t) => {
  const hub = await threeInAHub();
  t.after(() => hub.close());
  const [{ page, errors }] = hub.people;
  const file = path.join(hub.root, "Pendulum.mo");
  await openText(page, "Pendulum.mo");
  await page.evaluate(() => fetch("../auth/sign-out", { method: "POST" }));
  const ended = page.locator(".stage-text [role=status]", { hasText: "Access ended." });
  await ended.waitFor({ timeout: 20_000 });
  const dialog = page.getByRole("dialog", { name: "Access ended" });
  await dialog.waitFor();
  await signInElsewhere(page, hub.front);
  await dialog.waitFor({ state: "detached" }); // nobody closed it: it goes by itself
  await page.getByText("Access ended.").first().waitFor({ state: "detached" }); // in the text and over the page
  await typeAfter(page, "// The rod", "// typed after signing in again");
  assert.ok(await until(() => fs.readFileSync(file, "utf8").includes("// typed after signing in again")));
  assert.deepEqual(errors, []);
});

// a person may be back in the tab before its text has heard that the sign-in it asks as is over
test("signed out and in again before the text heard of it: it goes on", { skip, timeout: 120_000 }, async (t) => {
  const hub = await threeInAHub();
  t.after(() => hub.close());
  const [{ page, errors }] = hub.people;
  const file = path.join(hub.root, "Pendulum.mo");
  await openText(page, "Pendulum.mo");
  // the text's stream tries again only once the person is signed in and back
  let holding = false,
    tries = 0,
    release = () => {};
  const back = new Promise<void>((resolve) => (release = resolve));
  await page.routeWebSocket(/\/live\/events\?/, async (socket) => {
    if (holding) {
      tries++;
      await back;
    }
    socket.connectToServer();
  });
  // the stream it has opened before it could be watched
  await page.reload();
  await openText(page, "Pendulum.mo");
  holding = true;
  await page.evaluate(() => fetch("../auth/sign-out", { method: "POST" }));
  assert.ok(await until(() => tries > 0));
  await signInElsewhere(page, hub.front);
  release();
  await typeAfter(page, "// The rod", "// typed after signing in again");
  assert.ok(await until(() => fs.readFileSync(file, "utf8").includes("// typed after signing in again")));
  assert.deepEqual(errors, []);
});

test("the hub is shared again: a page from before says that its access ended, and goes on once signed in", {
  skip,
  timeout: 180_000,
}, async (t) => {
  const hub = await threeInAHub();
  t.after(() => hub.close());
  const [{ page, errors }] = hub.people;
  const file = path.join(hub.root, "Pendulum.mo");
  await openText(page, "Pendulum.mo");
  await hub.front.close();
  await banner(page).waitFor();
  // at the same address, with another server and another code
  const front = await startFront(hub.root, { port: Number(new URL(hub.front.origin).port) });
  t.after(() => front.close());
  await page.getByText("Access ended.").first().waitFor({ timeout: 20_000 });
  await banner(page).waitFor({ state: "detached" });

  await signInElsewhere(page, front);
  await page.getByText("Access ended.").first().waitFor({ state: "detached" });
  await typeAfter(page, "// The rod", "// typed after signing in again");
  assert.ok(await until(() => fs.readFileSync(file, "utf8").includes("// typed after signing in again")));
  assert.equal(await page.getByRole("dialog", { name: "Articula stopped" }).count(), 0, "the page gave up");
  assert.deepEqual(errors, []);
});

test("the right to run taken while her run goes: the run ends as a stopped one, and no failure is said", {
  skip,
  timeout: 240_000,
}, async (t) => {
  const hub = await threeOnThePendulum(t);
  const [ada, ben] = hub.people;
  // it takes long, so that her right goes while it is simulated: one that is stopped as it is built leaves no run
  await ada.page.keyboard.press("Escape");
  await ada.page.keyboard.press("Control+.");
  await ada.page.getByRole("textbox", { name: "Stop time" }).fill("1000000");
  await simulate(ada.page);
  await ben.page.locator(".run-list .pb-picture-card", { hasText: / of .+ s/ }).waitFor({ timeout: 90_000 });
  hub.front.say("Ada", "edit", 3000);
  // her page's line is cut, and the server ends the run she started, as Stop does
  await stopKey(ada.page).waitFor({ state: "detached" });
  assert.equal(await ada.page.getByText(/went away|Simulating|failed/).count(), 0, "a cut line reads as a failed run");
  const stopped = (page: Page) => page.locator(".run-list .pb-picture-card .stopped", { hasText: "stopped at " });
  await stopped(ben.page).waitFor({ timeout: 90_000 });
  await stopped(ada.page).waitFor({ timeout: 90_000 });
  assert.equal(await ada.page.getByText(/went away|failed/).count(), 0);
  assert.equal(await ben.page.getByText(/went away|failed/).count(), 0);
  assert.deepEqual(ada.errors, []);
});

test("a hub that stops answering reads as no connection, until it answers again", {
  skip,
  timeout: 240_000,
}, async (t) => {
  const hub = await threeOnThePendulum(t);
  const [ada] = hub.people;
  // the computer that shares the hub sleeps: nothing closes the line, and no word comes
  const who = "**/auth/workspace";
  await ada.page.route(who, () => {});
  await banner(ada.page).waitFor({ timeout: 30_000 });
  await ada.page.unroute(who);
  await banner(ada.page).waitFor({ state: "detached", timeout: 30_000 });
  fs.writeFileSync(path.join(hub.root, "Arm.mo"), "model Arm\nend Arm;\n");
  await ada.page.locator(`.file-row[data-path$="/Arm.mo"]`).waitFor({ timeout: 30_000 });
  assert.deepEqual(ada.errors, []);
});

test("a connection lost while the equations are counted says nothing of the count", {
  skip,
  timeout: 240_000,
}, async (t) => {
  const hub = await threeOnThePendulum(t);
  const [ada, ben] = hub.people;
  const count = ada.page.getByLabel("Equation and unknown balance");
  await count.filter({ hasText: "2 / 2" }).waitFor();
  // the next count Ada's page asks for stays on its way, until the line goes
  await ada.page.evaluate(() => {
    const send = WebSocket.prototype.send;
    const page = window as unknown as { counting?: boolean; send: typeof send };
    page.send = send;
    WebSocket.prototype.send = function (data) {
      if (String(data).includes('"op":"check_model"')) page.counting = true;
      else send.call(this, data);
    };
  });
  await typeAfter(ben.page, "end Pendulum;", "// seen");
  await ada.page.waitForFunction(() => (window as unknown as { counting?: boolean }).counting);
  await offline(ada.page, true);
  await banner(ada.page).waitFor();
  assert.equal(await ada.page.getByText(/went away/).count(), 0, "the lost line reads as a failed count");
  await ada.page.evaluate(() => {
    WebSocket.prototype.send = (window as unknown as { send: WebSocket["send"] }).send;
  });
  await offline(ada.page, false);
  await count.filter({ hasText: "2 / 2" }).waitFor();
  assert.deepEqual(ada.errors, []);
});

test("a run that ends while a window is away", { skip, timeout: 240_000 }, async (t) => {
  const hub = await threeOnThePendulum(t);
  const [ada, ben] = hub.people;
  // Ada watches Ben's, is cut off, and is back when it has ended: it gives its result
  await simulate(ben.page);
  await stopKey(ada.page).waitFor({ timeout: 30_000 });
  await offline(ada.page, true);
  await stopKey(ada.page).waitFor({ state: "detached" });
  await completes(ben.page, 1, "Ben's own");
  await offline(ada.page, false);
  await completes(ada.page, 1, "what Ada watched");

  // her own: the request is cut off and isn't sent again, which is no failure and said to nobody; the run ends while
  // she is away and gives its result by its number
  await simulate(ada.page);
  await stopKey(ben.page).waitFor({ timeout: 30_000 });
  await offline(ada.page, true);
  await stopKey(ada.page).waitFor({ state: "detached" });
  assert.equal(await ada.page.getByText(/went away|Simulating/).count(), 0, "the cut line reads as a failed run");
  await stopKey(ben.page).waitFor({ state: "detached" });
  await offline(ada.page, false);
  await completes(ada.page, 2, "her own run");
  assert.equal(
    await ada.page.evaluate(() => (window as unknown as { asked: number }).asked),
    1,
    "Ada asked for one run",
  );

  // one that is stopped while she is away says nothing and stops turning. It takes long: a run of a second or two can
  // end on its own before Stop is pressed
  await ben.page.keyboard.press("Escape"); // the run notch closed, whether or not the last run left it open
  await ben.page.keyboard.press("Control+."); // and open, with the focus in it: its stop time takes typing
  await ben.page.getByRole("textbox", { name: "Stop time" }).fill("1000000");
  await simulate(ben.page);
  await stopKey(ada.page).waitFor({ timeout: 30_000 });
  await offline(ada.page, true);
  await stopKey(ben.page).click();
  await ben.page.getByRole("button", { name: "Stop", exact: true }).waitFor({ state: "detached" });
  await offline(ada.page, false);
  fs.writeFileSync(path.join(hub.root, "Arm.mo"), "model Arm\nend Arm;\n");
  await ada.page.locator(`.file-row[data-path$="/Arm.mo"]`).waitFor({ timeout: 30_000 });
  assert.equal(await stopKey(ada.page).count(), 0);
  assert.equal(await ada.page.locator(".run-list [aria-busy]").count(), 0);
  assert.deepEqual(ada.errors, []);
});
