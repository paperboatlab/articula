// Two people on one model's diagram (articula#517): each kind of edit one of them makes is in the file and on the
// other's diagram, and one Ctrl Z of the one who made it takes it back, to the byte. And one who draws while the other
// types in the text of the same model: neither loses anything.
// Needs: the app shared (share/), the server's guest rules, the live routes and live text.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import type { Page } from "playwright-core";
import { PX_PER_UNIT } from "../../src/store/exprs.ts";
import { launch, tempDir } from "../browser.ts";
import { startFront } from "./front.ts";
import { needs } from "./needs.ts";
import { signIn } from "./people.ts";
import { openText, textSeen, type, typeAfter, until } from "./text.ts";

const skip = needs("share", "guestRules", "liveRoutes", "liveText");

const HUB: Record<string, string> = {
  ".paperboat/hub.toml": `name = "Furuta Lab"\n`,
  "Lab/package.mo": `package Lab "The arm's drive"
  connector In = input Real;
  connector Out = output Real;
end Lab;
`,
  "Lab/Amp.mo": `within Lab;
block Amp "A gain"
  parameter Real k = 1 "Gain";
  In u annotation(Placement(transformation(origin = {-100, 0}, extent = {{-10, -10}, {10, 10}})));
  Out y annotation(Placement(transformation(origin = {100, 0}, extent = {{-10, -10}, {10, 10}})));
equation
  y = k*u;
  annotation(Icon(graphics = {Rectangle(extent = {{-100, 100}, {100, -100}})}));
end Amp;
`,
  "Lab/Rig.mo": `within Lab;
model Rig "Three gains"
  // by hand
  Amp a(k=2)  annotation (Placement(transformation(extent={{-70,10},{-50,30}}))); // the first
  Amp b annotation (Placement(transformation(extent={{-10,10},{10,30}})));
  Amp c annotation (Placement(transformation(extent={{50,10},{70,30}})));
  final parameter Real arm(unit="m")=0.2 "its length",  mass = 0.1; // both

equation
  a.u = arm*time;
  connect(a.y, b.u); // one after the other
end Rig;
`,
  "data/gains.toml": "k = 6.5\n",
  "data/ramp.csv": "time,u,y\n0,0,1\n1,.5,2\n",
};

/** The hub, with Ada and Ben on the diagram of Rig. */
async function twoOnRig() {
  const tmp = tempDir("articula-shared-draw-");
  const root = path.join(tmp, "Furuta Lab");
  for (const [name, text] of Object.entries(HUB)) {
    fs.mkdirSync(path.dirname(path.join(root, name)), { recursive: true });
    fs.writeFileSync(path.join(root, name), text);
  }
  const file = path.join(fs.realpathSync(root), "Lab/Rig.mo");
  const front = await startFront(fs.realpathSync(root));
  const browser = await launch();
  const close = async () => {
    await browser.close();
    await front.close();
    fs.rmSync(tmp, { recursive: true, force: true });
  };
  try {
    const people = [await signIn(browser, front, "Ada"), await signIn(browser, front, "Ben")];
    for (const { page } of people) {
      await page.locator('.file-row[data-path$="/Lab"]').click();
      await page.locator('.file-row[data-path$="/Rig.mo"]').click();
      await page.getByRole("radio", { name: "Diagram" }).click();
      await page.locator('.react-flow__node[data-id="c"]').waitFor();
      await page.locator('.react-flow__edge[data-id="a.y|b.u"]').waitFor({ state: "attached" }); // a level wire has no height
      await page.waitForTimeout(500); // the view is fitted to the model once
    }
    const [ada, ben] = people.map((p) => p.page) as [Page, Page];
    const errors = () => people.flatMap((p) => p.errors.map((e) => `${p.name}'s page: ${e}`));
    return { ada, ben, close, errors, file, disk: () => fs.readFileSync(file, "utf8") };
  } catch (e) {
    await close();
    throw e;
  }
}

/** The diagram as this person sees it: each part with its place and the sides of its ports, and the wires. */
const seen = (page: Page) =>
  page
    .locator(".react-flow")
    .evaluate((flow) =>
      [
        ...[...flow.querySelectorAll<HTMLElement>(".react-flow__node")].map(
          (n) =>
            `${n.dataset.id} ${n.style.transform} ${[...n.querySelectorAll<HTMLElement>(".react-flow__handle")].map((h) => `${h.dataset.handleid} ${h.dataset.handlepos}`).sort()}`,
        ),
        ...[...flow.querySelectorAll<HTMLElement>(".react-flow__edge")].map((e) => `${e.dataset.id}`),
      ].sort(),
    );

const node = (page: Page, name: string) => page.locator(`.react-flow__node[data-id="${name}"]`);

async function drag(page: Page, from: { x: number; y: number }, to: { x: number; y: number }) {
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move((from.x + to.x) / 2, (from.y + to.y) / 2, { steps: 5 });
  await page.mouse.move(to.x, to.y, { steps: 5 });
  await page.mouse.up();
}

async function port(page: Page, part: string, id: string) {
  const box = (await node(page, part).locator(`.react-flow__handle[data-handleid="${id}"]`).boundingBox())!;
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}

async function move(page: Page, part: string, by: number) {
  const box = (await node(page, part).boundingBox())!;
  const at = { x: box.x + box.width / 2, y: box.y + 6 }; // no port there
  await drag(page, at, { x: at.x, y: at.y + by });
}

/** `part` chosen, then `key`. */
async function press(page: Page, part: string, key: string) {
  await node(page, part).click({ position: { x: 16, y: 6 } });
  await page.keyboard.press(key);
}

/** Import ▸ `kind`, with the file it finds in the hub, once the dialog has read it and shows `read` of it. */
async function importInto(page: Page, kind: string, read: string | RegExp, more?: () => Promise<unknown>) {
  await page.locator('[data-menu="model"]').click();
  await page.locator(".menu-item", { hasText: "Import" }).first().hover();
  await page.getByRole("menuitem", { name: kind }).click();
  await more?.();
  const dialog = page.getByRole("dialog");
  await dialog.getByText(read).waitFor();
  await dialog
    .getByRole("button", { name: /^Import\b/ })
    .last()
    .click();
  await dialog.waitFor({ state: "hidden" });
}

const EDITS: [string, (page: Page) => Promise<unknown>, RegExp][] = [
  [
    "a move",
    (p) => move(p, "c", 80),
    /Amp c annotation \(Placement\(transformation\(extent=\{\{50,-\d+\},\{70,-\d+\}\}/,
  ],
  ["a turn", (p) => press(p, "b", "r"), /Amp b annotation \(Placement\(transformation\(.*rotation = 270\.0/],
  ["a wire", async (p) => drag(p, await port(p, "b", "y"), await port(p, "c", "u")), /^ {2}connect\(b\.y, c\.u\);$/m],
  [
    "a part",
    async (p) => {
      await p.getByRole("tab", { name: "Library" }).click();
      await p.getByPlaceholder("Search components, ports, domains…").fill("Lab.Amp");
      await p.locator(".library-card", { has: p.getByTitle("Lab.Amp", { exact: true }) }).dblclick();
    },
    /^ {2}Lab\.Amp A1 annotation\(/m,
  ],
  [
    "a Delete",
    (p) => press(p, "b", "Delete"),
    /a\.u = arm\*time;\nend Rig;|a\.u = arm\*time;\n {2}\/\/ one after the other\nend Rig;/,
  ],
  ["a copy", (p) => press(p, "a", "ControlOrMeta+d"), /^ {2}Lab\.Amp A1\(k = 2\) annotation\(/m],
  [
    "a parameter",
    async (p) => {
      await node(p, "a").click({ position: { x: 16, y: 6 } });
      await p.getByRole("dialog", { name: "a parameters" }).locator("input").first().fill("7");
      await p.keyboard.press("Enter");
    },
    /Amp a\(k=7\) {2}annotation/,
  ],
  [
    "an import of parameters",
    (p) =>
      importInto(p, "Parameters", /k +1 +→ 6\.5/, async () => {
        await p.getByRole("button", { name: "Into", exact: true }).click();
        await p.getByRole("menu", { name: "Into" }).getByText("b", { exact: true }).click();
      }),
    /Amp b\(k = 6\.5\) annotation/,
  ],
  [
    "an import of a table",
    (p) => importInto(p, "Data table", "Time is the first (time)"),
    /CombiTimeTable table\(tableOnFile = false, table = \[0, 0, 1; 1, 0\.5, 2\], columns = \{2\}/,
  ],
  [
    "a new name of a parameter",
    async (p) => {
      await p.getByRole("button", { name: "Show Variables" }).click();
      await p.getByLabel("Name of arm", { exact: true }).fill("reach");
      await p.keyboard.press("Enter");
    },
    /final parameter Real reach\(unit="m"\)=0\.2 "its length", {2}mass = 0\.1; \/\/ both\n.*a\.u = reach\*time;/s,
  ],
  [
    "a parameter made private",
    async (p) => {
      await p.getByRole("radio", { name: "paperboat" }).click();
      await p.locator(".var-row", { hasText: /^parm/ }).getByRole("button", { name: "passthrough" }).click();
    },
    /parameter Real mass = 0\.1; \/\/ both\n\nprotected\n {2}final parameter Real arm\(unit="m"\)=0\.2 "its length";\n/,
  ],
];

test("each edit of the diagram is in the file and on the other's diagram, and one Ctrl Z takes it back", {
  skip,
  timeout: 180_000,
}, async (t) => {
  const { ada, ben, close, errors, file, disk } = await twoOnRig();
  try {
    const before = disk();
    const start = await seen(ada);
    assert.deepEqual(await seen(ben), start);
    /** Waits until both have the same diagram, which `is` the first one or not. */
    const both = async (is: boolean) => {
      let [a, b]: string[][] = [[], []];
      const same = await until(async () => {
        [a, b] = [await seen(ada), await seen(ben)];
        return a.join() === b.join() && (a.join() === start.join()) === is;
      });
      assert.ok(same, `Ada sees\n${a.join("\n")}\nand Ben\n${b.join("\n")}`);
    };
    for (const [what, act, says] of EDITS)
      await t.test(what, async () => {
        await act(ada);
        try {
          assert.ok(await until(() => says.test(disk())), `${what} is not in ${path.basename(file)}:\n${disk()}`);
          // a comment is never lost, whatever goes
          for (const words of ["// by hand", "// the first", "// one after the other"])
            assert.ok(disk().includes(words), words);
          if (!what.includes("parameter")) await both(false);
        } finally {
          await ada.locator(".canvas").focus();
          await ada.keyboard.press("ControlOrMeta+z");
        }
        assert.ok(await until(() => disk() === before), `Ctrl Z after ${what} leaves\n${disk()}`);
        await both(true);
      });
    assert.deepEqual(errors(), []);
  } finally {
    await close();
  }
});

test("an import reads no file outside the hub", { skip, timeout: 60_000 }, async () => {
  const { ada, close, file } = await twoOnRig();
  const secret = path.join(file, "../../../secret.toml");
  try {
    fs.writeFileSync(secret, "k = 1\n");
    const read = (name: string) =>
      ada.evaluate(
        (name) =>
          new Promise<{ msg?: string; result?: { text: string } }>((ok, no) => {
            const socket = new WebSocket(location.href.replace(/^http/, "ws"));
            socket.onopen = () => socket.send(JSON.stringify({ id: 1, op: "read_data", file: name }));
            socket.onmessage = ({ data }) => JSON.parse(data).id === 1 && ok(JSON.parse(data));
            socket.onclose = () => no(new Error("the socket closed"));
          }),
        name,
      );
    assert.equal((await read("data/gains.toml")).result?.text, "k = 6.5\n");
    for (const name of ["../secret.toml", "data/../../secret.toml", secret])
      assert.equal((await read(name)).msg, "articula.msg.outside-workspace", name);
  } finally {
    await close();
  }
});

test("one draws while the other types: both stay, and each Ctrl Z takes back one's own", {
  skip,
  timeout: 90_000,
}, async () => {
  const { ada, ben, close, errors, disk } = await twoOnRig();
  try {
    const before = disk();
    const place = /(?<=Amp c annotation \()[^;]*/;
    /** One of Ada's moves or keys, and what the file then holds of c's place. */
    const moves = async (act: () => Promise<unknown>) => {
      const was = place.exec(disk())![0];
      await act();
      assert.ok(await until(() => place.exec(disk())![0] !== was), "c has another place in the file");
    };
    // where c stands on Ada's diagram, and where the file has it: the same once the page has read the file again
    const top = async () =>
      Number(/translate\([^,]*, (-?[\d.]+)px/.exec((await node(ada, "c").getAttribute("style"))!)![1]);
    const low = () => Number(/\{\{50, ?(-?\d+)/.exec(place.exec(disk())![0])![1]);
    const [top0, low0] = [await top(), low()];
    const read = () => until(async () => (await top()) === top0 - (low() - low0) * PX_PER_UNIT);
    await openText(ben, "Rig.mo");
    await typeAfter(ben, "// by hand", "// B");
    const typing = type(ben, "en types this while Ada moves the parts about, and he has a lot to say");
    await moves(() => move(ada, "c", 60));
    await moves(() => move(ada, "c", -30));
    await typing;

    // a line half typed: the diagram takes no change, says why, and is as it was
    await ben.keyboard.press("Enter");
    await type(ben, "Real slow");
    assert.ok(await until(() => disk().includes("Real slow")));
    assert.ok(await read(), "Ada's diagram has her last move as the file does");
    const [half, shown] = [disk(), await seen(ada)];
    await move(ada, "c", 60);
    await ada.getByRole("alert").filter({ hasText: "Nothing changed: the text has an error" }).waitFor();
    await until(async () => (await seen(ada)).join() === shown.join());
    assert.deepEqual(await seen(ada), shown);
    assert.equal(disk(), half);
    await type(ben, " = time;");
    assert.ok(await until(() => disk().includes("Real slow = time;")));
    await moves(() => move(ada, "c", 60));

    const typed = before.replace("// by hand\n", (line) => `${line}${/ {2}\/\/ Ben .*\n.*\n/.exec(disk())![0]}`);
    assert.equal(disk().replace(place, ""), typed.replace(place, ""), "the moves and the lines, and nothing else");
    assert.ok(await until(async () => (await textSeen(ben)) === disk()));
    for (let n = 0; n < 3; n++) await moves(() => ada.keyboard.press("ControlOrMeta+z"));
    assert.equal(disk(), typed, "Ada's moves are back, and Ben's lines stay");
    await moves(() => ada.keyboard.press("ControlOrMeta+Shift+z"));
    assert.deepEqual(errors(), []);
  } finally {
    await close();
  }
});
