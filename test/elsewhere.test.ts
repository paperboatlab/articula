// In a browser, a window while another one switches the server's folder or hub: with nothing unsaved it is loaded again
// for what is open now; with something it keeps it, says so, sends nothing, and goes on once its own is open again,
// also when the switch comes while its save is on its way. The built page (npm run build) against tank.ts's stand-in
// for the server, which says of the switch what the server says. Needs a Chrome or Chromium; skipped without it or
// dist/.
import assert from "node:assert/strict";
import { test } from "node:test";
import type { Page, WebSocketRoute } from "playwright-core";
import { CTRL, dist, launch, skipBuilt } from "./browser.ts";
import { HELD, openTank, reply, TANK } from "./tank.ts";

const KEY = CTRL === "Ctrl" ? "Control" : "Meta";
const MINE = { kind: "folder", root: "/w", name: "w" };
const BETA = { kind: "hub", root: "/beta", name: "beta" };

type Asked = { id: number; op: string; workspace?: string; file?: string; content?: string; base?: string };

/** The stand-in: what was asked, the server's open folder, and the save held back when `hold`. */
async function standIn(page: Page) {
  const s = {
    asked: [] as Asked[],
    open: MINE as typeof MINE,
    hold: false,
    gone: false, // this window's folder can't be opened
    socket: undefined as unknown as WebSocketRoute,
    /** Another window switched: the server's word to this one. */
    switched(open: typeof MINE) {
      s.open = open;
      s.socket.send(JSON.stringify({ op: "workspace", workspace: open }));
    },
    of: (op: string) => s.asked.filter((m) => m.op === op),
  };
  await openTank(
    page,
    dist,
    (m) => {
      s.asked.push(m);
      if (m.op === "workspace") return s.open;
      if (m.op === "open_folder") {
        if (!s.gone) return (s.open = MINE);
        const no = { id: m.id, ok: false, error: "no folder /w", msg: "articula.msg.no-folder" };
        setTimeout(() => s.socket.send(JSON.stringify(no)), 50);
        return HELD;
      }
      if (m.op === "save" && s.hold) return HELD;
      return reply(m);
    },
    "",
    (ws) => {
      s.socket = ws;
    },
  );
  await page.waitForTimeout(500); // the first reads are done
  return s;
}

async function typeInText(page: Page) {
  await page.getByRole("radio", { name: "Text" }).click();
  const code = page.locator(".stage-text .cm-content");
  await code.click();
  await page.keyboard.press(`${KEY}+End`);
  await page.keyboard.type("// typed here");
  await page.waitForFunction(() => document.title.startsWith("● "));
  return code;
}

const card = (page: Page) => page.getByRole("dialog", { name: "Your changes to Tank.mo aren't saved" });
const key = (page: Page, name: string) => card(page).getByRole("button", { name, exact: true });
const until = async (what: string, so: () => boolean) => {
  for (let i = 0; i < 200 && !so(); i++) await new Promise((ok) => setTimeout(ok, 50));
  assert.ok(so(), what);
};

test("another window's switch loads a window with nothing unsaved again, for the open hub", {
  skip: skipBuilt,
  timeout: 120_000,
}, async () => {
  const browser = await launch();
  try {
    const page = await browser.newPage();
    const s = await standIn(page);
    assert.ok(
      s.of("tree").every((m) => m.workspace === "/w"),
      "every request names the window's folder",
    );
    const opens = s.of("open").length;
    s.switched(BETA);
    await until("the window is loaded again", () => s.of("open").length > opens);
    await until("on the open hub", () => s.of("tree").at(-1)?.workspace === "/beta");
    assert.equal(await card(page).count(), 0);
  } finally {
    await browser.close();
  }
});

test("a window with unsaved text keeps it, sends nothing, and saves it once its own folder is open again", {
  skip: skipBuilt,
  timeout: 120_000,
}, async () => {
  const browser = await launch();
  try {
    const page = await browser.newPage();
    // http://articula.test is no secure page: it has no clipboard of its own
    await page.addInitScript(() => {
      const clipboard = { writeText: async (t: string) => void ((window as { copied?: string }).copied = t) };
      Object.defineProperty(navigator, "clipboard", { value: clipboard });
    });
    const s = await standIn(page);
    const code = await typeInText(page);
    const opens = s.of("open").length;
    s.switched(BETA);
    await card(page).waitFor();
    assert.equal(
      await card(page).locator("p").innerText(),
      "Another Articula window opened the hub beta, and all Articula windows share one hub. To save your changes, go back to w.",
    );
    const before = s.asked.length;
    // someone still typing: nothing is pressed
    await page.keyboard.press("Enter");
    await page.keyboard.press("Space");
    await page.keyboard.press(`${KEY}+s`);
    await page.waitForTimeout(500);
    assert.equal(s.asked.slice(before).filter((m) => m.op === "open_folder").length, 0);
    assert.equal(s.of("open").length, opens, "nor discarded");
    assert.deepEqual(
      s.asked.slice(before).filter((m) => m.op === "save"),
      [],
      "no save while another hub is open",
    );
    assert.equal(s.of("open").length, opens, "nor is the window loaded again");
    assert.equal(await key(page, "Copy").count(), 0);

    s.gone = true;
    await key(page, "Go back to w").click();
    assert.equal(await card(page).getByRole("alert").innerText(), "no folder /w");
    await key(page, "Copy").click();
    assert.match((await page.evaluate(() => (window as { copied?: string }).copied))!, /\/\/ typed here/);
    s.gone = false;
    await key(page, "Go back to w").click();
    await card(page).waitFor({ state: "detached" });
    await until("its file is read into omc again", () => s.of("open").length > opens);
    assert.equal(s.of("open").at(-1)!.file, "/w/Tank.mo");
    assert.match(await code.innerText(), /\/\/ typed here/);
    await code.click();
    await page.keyboard.press(`${KEY}+s`);
    await until("saved", () => s.of("save").length === 1);
    const save = s.of("save")[0];
    assert.equal(save.workspace, "/w");
    assert.equal(save.file, "/w/Tank.mo");
    assert.equal(save.base, TANK);
    assert.match(save.content!, /\/\/ typed here/);
    assert.ok(
      s.asked.every((m) => m.workspace === undefined || m.workspace === "/w"),
      "nothing was ever asked as the other hub's",
    );
  } finally {
    await browser.close();
  }
});

test("a switch while a save is on its way: the refused save keeps the text, and the window says why", {
  skip: skipBuilt,
  timeout: 120_000,
}, async () => {
  const browser = await launch();
  try {
    const page = await browser.newPage();
    const s = await standIn(page);
    const code = await typeInText(page);
    s.hold = true;
    await page.keyboard.press(`${KEY}+s`);
    await until("the save is on its way", () => s.of("save").length === 1);
    const save = s.of("save")[0];
    assert.equal(save.workspace, "/w", "named by the folder its text was read from");
    s.switched(BETA);
    s.socket.send(
      JSON.stringify({
        id: save.id,
        ok: false,
        error: "another folder or hub is open now: nothing is read or written",
        msg: "articula.msg.other-hub",
        workspace: BETA,
      }),
    );
    await card(page).waitFor();
    assert.ok((await page.title()).startsWith("● "), "still unsaved");
    assert.match(await code.innerText(), /\/\/ typed here/);
    // and closed there
    s.switched({ kind: null } as unknown as typeof MINE);
    await key(page, "Open w").waitFor();
    assert.equal(
      await card(page).locator("p").innerText(),
      "Another Articula window closed the folder w. To save your changes, open it again.",
    );
    assert.equal(await key(page, "Discard changes").count(), 1);
  } finally {
    await browser.close();
  }
});
