// Two people on one model's diagram (articula#517): each kind of edit one of them makes is in the file and on the
// other's diagram, and one Ctrl Z of the one who made it takes it back, to the byte. And one who draws while the other
// types in the text of the same model: neither loses anything.
// Needs: the app shared (share/), the server's guest rules, the live routes and live text.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import type { Locator, Page } from "playwright-core";
import { PX_PER_UNIT } from "../../src/store/exprs.ts";
import { acrossIcon, launch, openVariable, tempDir } from "../browser.ts";
import type { May } from "./app.ts";
import { startFront } from "./front.ts";
import { needs } from "./needs.ts";
import { signIn } from "./people.ts";
import { lineAfter, openText, textSeen, type, typeAfter, until } from "./text.ts";

const skip = needs("share", "guestRules", "liveRoutes", "liveText");

const HUB: Record<string, string> = {
  ".paperboat/hub.toml": `name = "Furuta Lab"\n`,
  "Lab/package.mo": `package Lab "The arm's drive"
  connector In = input Real;
  connector Out = output Real;
  expandable connector Bus "Signals under names"
  end Bus;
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
  "Lab/Sense.mo": `within Lab;
block Sense "A sensor"
  parameter Real k=1 "Gain"; // as measured
  annotation(Icon(graphics={Rectangle(extent={{-100,100},{100,-100}}),
    Text(extent={{-40,60},{40,40}}, textString="k = %k")}));
end Sense;
`,
  "Lab/Sky.mo": `within Lab;
model Sky "The weather, which every part looks for as sky"
  annotation(defaultComponentName="sky", defaultComponentPrefixes="inner");
end Sky;
`,
  "Lab/Base.mo": `within Lab;
model Base "What both show"
  annotation(Icon(graphics={
    Rectangle(extent={{-80,80},{80,-80}}, lineColor={0,0,0}),
    Line(points={{-50,0},{50,0}}, color={0,0,0})}));
end Base;
`,
  "Lab/Part.mo": `within Lab;
model Part "by hand"
  extends Base;
  annotation(Icon(graphics={Ellipse(extent={{-20,20},{20,-20}}, lineColor={0,0,0})}));
end Part;
`,
  "data/gains.toml": "k = 6.5\n",
  "data/ramp.csv": "time,u,y\n0,0,1\n1,.5,2\n",
};

/** The hub, with Ada and Ben on the diagram of Rig, whose text is `rig`; `may`: what each of them may do. */
const RUN = "The host hasn't let you run code in this hub. Ask the host to allow it.";

async function twoOnRig(rig = HUB["Lab/Rig.mo"]!, may?: (name: string) => May) {
  const tmp = tempDir("articula-shared-draw-");
  const root = path.join(tmp, "Furuta Lab");
  for (const [name, text] of Object.entries({ ...HUB, "Lab/Rig.mo": rig })) {
    fs.mkdirSync(path.dirname(path.join(root, name)), { recursive: true });
    fs.writeFileSync(path.join(root, name), text);
  }
  const file = path.join(fs.realpathSync(root), "Lab/Rig.mo");
  const front = await startFront(fs.realpathSync(root), { may });
  const browser = await launch();
  const close = async () => {
    await browser.close();
    await front.close();
    fs.rmSync(tmp, { recursive: true, force: true });
  };
  try {
    const people = [await signIn(browser, front, "Ada"), await signIn(browser, front, "Ben")];
    for (const { page } of people) {
      // Lab is open already: the page shows a model of it at once
      await page.locator('.file-row[data-path$="/Rig.mo"]').click();
      await page.getByRole("radio", { name: "Diagram" }).click();
      await page.locator('.react-flow__node[data-id="c"]').waitFor();
      await page.locator('.react-flow__edge[data-id="a.y|b.u"]').waitFor({ state: "attached" }); // a level wire has no height
      await page.waitForTimeout(500); // the view is fitted to the model once
    }
    const [ada, ben] = people.map((p) => p.page) as [Page, Page];
    const errors = () => people.flatMap((p) => p.errors.map((e) => `${p.name}'s page: ${e}`));
    return { ada, ben, front, close, errors, file, disk: () => fs.readFileSync(file, "utf8") };
  } catch (e) {
    await close();
    throw e;
  }
}

/** The diagram as this person sees it: each part with its place and the sides of its ports, the wires, and what is
 *  drawn beside them. */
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
        ...[...flow.querySelectorAll(".diagram-art")].map((art) => art.innerHTML.replace(/dia[\w-]+/g, "")),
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
  // a port that a wire goes in and out of has a handle for each, one on the other
  const box = (await node(page, part).locator(`.react-flow__handle[data-handleid="${id}"]`).first().boundingBox())!;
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

/** A press on the bare diagram, under the parts. */
async function bare(page: Page) {
  const [canvas, part] = [await page.locator(".react-flow").boundingBox(), await node(page, "b").boundingBox()];
  await page.mouse.click(part!.x, (part!.y + part!.height + canvas!.y + canvas!.height) / 2);
}

/** One of the diagram's own tools, then a click under the parts. */
async function graphic(page: Page, tool: string) {
  await page.getByRole("button", { name: tool, exact: true }).click();
  await bare(page);
}

/** The part `cls`, from the Library. */
async function add(page: Page, cls: string) {
  await page.getByRole("tab", { name: "Library" }).click();
  await page.getByPlaceholder("Search components, ports, domains…").fill(cls);
  await page.locator(".library-card", { has: page.getByTitle(cls, { exact: true }) }).dblclick();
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
    "a wire's end moved",
    async (p) => {
      const end = await p.locator('.react-flow__edge[data-id="a.y|b.u"] .react-flow__edgeupdater-target').boundingBox();
      await drag(p, { x: end!.x + end!.width / 2, y: end!.y + end!.height / 2 }, await port(p, "c", "u"));
    },
    // its statement, where it stood, with the words beside it
    /a\.u = arm\*time;\n {2}connect\(a\.y, c\.u\); \/\/ one after the other\n/,
  ],
  ["a part", (p) => add(p, "Lab.Amp"), /^ {2}Lab\.Amp A1 annotation\(/m],
  ["a part that others look for by its name (#643)", (p) => add(p, "Lab.Sky"), /^ {2}inner Lab\.Sky sky annotation\(/m],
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
    "a text on it",
    (p) => graphic(p, "Text on the diagram"),
    /^ {2}annotation\(\s*Diagram\(graphics = \{Text\(.*A note/m,
  ],
  ["a rectangle on it", (p) => graphic(p, "Rectangle"), /Diagram\(graphics = \{Rectangle\(/],
  ["a line on it", (p) => graphic(p, "Line"), /Diagram\(graphics = \{Line\(/],
  [
    "a simulation setup",
    async (p) => {
      await p.locator('[data-menu="simulate"], [data-menu="model"]').first().click();
      await p.getByRole("menuitem", { name: "Simulation setup" }).click();
      const setup = p.getByRole("dialog", { name: "Simulation setup" });
      await setup.getByRole("tab", { name: "Simulation flags" }).click();
      await setup.getByRole("textbox", { name: "Override" }).fill("k=3");
      await setup.getByRole("button", { name: "Done" }).click();
    },
    /experiment\(StartTime = 0, StopTime = 1.*\)[\s\S]*override = "k=3"/,
  ],
  [
    "a new name of a parameter",
    async (p) => {
      await p.keyboard.press("Alt+v");
      await openVariable(p, "arm");
      await p.getByLabel("Name of arm", { exact: true }).fill("reach");
      await p.keyboard.press("Enter");
    },
    /final parameter Real reach\(unit="m"\)=0\.2 "its length", {2}mass = 0\.1; \/\/ both\n.*a\.u = reach\*time;/s,
  ],
  [
    "a parameter made private",
    async (p) => {
      // ticked off in Export station, which opens for them though they may not run code here, its key off; Variables,
      // behind the window, says when the model has it
      await p.keyboard.press("Alt+v");
      const row = p.locator(".modelvars .var-row-head", { hasText: "arm" });
      await p.keyboard.press("ControlOrMeta+e");
      const dialog = p.getByRole("dialog", { name: "Export" });
      await dialog.getByRole("option", { name: /^Station/ }).click();
      const key = dialog.getByRole("button", { name: "Export station" });
      assert.deepEqual([await key.isDisabled(), await key.getAttribute("title")], [true, RUN]);
      await dialog.getByRole("checkbox", { name: "arm", exact: true }).click();
      await row.filter({ hasText: "protected" }).waitFor();
      await p.keyboard.press("Escape");
      await dialog.waitFor({ state: "hidden" });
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
          if (!/parameter|setup/.test(what)) await both(false);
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

test("a text that one puts on the diagram is reworded, moved and deleted by the other", {
  skip,
  timeout: 90_000,
}, async () => {
  const { ada, ben, close, errors, disk } = await twoOnRig();
  const text = (p: Page) => p.locator(".react-flow__node-drawing");
  const press = async (p: Page, how: "click" | "dblclick") => {
    const box = (await text(p).boundingBox())!;
    await p.mouse[how](box.x + box.width / 2, box.y + box.height / 2);
  };
  try {
    const before = disk();
    await graphic(ada, "Text on the diagram");
    await text(ben).waitFor();
    const at = disk().match(/Text\(extent = \{\{(-?\d+), /)![1]!;

    await press(ben, "dblclick");
    const field = ben.getByRole("textbox", { name: "Text on the diagram" });
    await field.fill("The valve");
    await field.press("Enter");
    assert.ok(await until(() => /textString = "The valve"/.test(disk())), disk());
    await ada.locator(".diagram-art text", { hasText: "The valve" }).waitFor();

    const box = (await text(ben).boundingBox())!;
    const from = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
    await drag(ben, from, { x: from.x + 40, y: from.y });
    assert.ok(await until(() => !disk().includes(`Text(extent = {{${at}, `)), disk());
    assert.ok(await until(async () => (await seen(ada)).join() === (await seen(ben)).join()), "both have it there");

    await ben.keyboard.press("Delete");
    assert.ok(await until(() => disk() === before), disk());
    assert.ok(await until(async () => (await text(ada).count()) === 0), "gone from Ada's diagram");
    await ben.locator(".canvas").focus();
    await ben.keyboard.press("ControlOrMeta+z");
    assert.ok(await until(() => /textString = "The valve"/.test(disk())), disk());
    assert.deepEqual(errors(), []);
  } finally {
    await close();
  }
});

test("parts one adds right after another each have a name and a place of their own (#626)", {
  skip,
  timeout: 90_000,
}, async () => {
  const { ada, ben, close, errors, disk } = await twoOnRig();
  try {
    const before = disk();
    await ada.getByRole("tab", { name: "Library" }).click();
    await ada.getByPlaceholder("Search components, ports, domains…").fill("Lab.Amp");
    const card = ada.locator(".library-card", { has: ada.getByTitle("Lab.Amp", { exact: true }) });
    for (let i = 0; i < 3; i++) await card.dblclick();
    const added = () =>
      [...disk().matchAll(/^ {2}Lab\.Amp (\w+) annotation\(.*(?:\n.*)?(origin ?= ?\{[^}]*\})/gm)].map((m) => [
        m[1],
        m[2],
      ]);
    assert.ok(await until(() => added().length === 3), disk());
    assert.deepEqual(new Set(added().map(([name]) => name)), new Set(["A1", "A2", "A3"]));
    assert.equal(new Set(added().map(([, place]) => place)).size, 3, disk());
    for (const page of [ada, ben])
      assert.ok(
        await until(async () => (await page.locator(".react-flow__node").count()) === 6),
        "both see all of them",
      );
    assert.deepEqual(await seen(ben), await seen(ada));
    await ada.locator(".canvas").focus();
    for (let left = 2; left >= 0; left--) {
      await ada.keyboard.press("ControlOrMeta+z");
      assert.ok(await until(() => added().length === left), disk());
    }
    assert.equal(disk(), before);
    assert.deepEqual(errors(), []);
  } finally {
    await close();
  }
});

test("two who add the same kind of part at the same moment get two names and two places (#629)", {
  skip,
  timeout: 180_000,
}, async () => {
  const { ada, ben, close, errors, disk } = await twoOnRig();
  try {
    const cards: Locator[] = [];
    for (const page of [ada, ben]) {
      await page.getByRole("tab", { name: "Library" }).click();
      await page.getByPlaceholder("Search components, ports, domains…").fill("Lab.Amp");
      cards.push(page.locator(".library-card", { has: page.getByTitle("Lab.Amp", { exact: true }) }));
      await cards.at(-1)!.waitFor();
    }
    const added = () =>
      [...disk().matchAll(/^ {2}Lab\.Amp (\w+) annotation\(.*(?:\n.*)?(origin ?= ?\{[^}]*\})/gm)].map((m) => [
        m[1],
        m[2],
      ]);
    // the two don't always pick before either hears of the other: a few times over, they do
    for (let round = 1; round <= 5; round++) {
      await Promise.all(cards.map((card) => card.dblclick()));
      const both = () => added().length === 2 * round && new Set(added().map(([name]) => name)).size === 2 * round;
      assert.ok(await until(both), `round ${round}: ${disk()}`);
      assert.equal(new Set(added().map(([, place]) => place)).size, 2 * round, disk());
      for (const page of [ada, ben])
        assert.ok(await until(async () => (await page.locator(".react-flow__node").count()) === 3 + 2 * round));
    }
    assert.deepEqual(await seen(ben), await seen(ada));
    assert.deepEqual(errors(), []);
  } finally {
    await close();
  }
});

test("a wire let go on a bus asks its name, and two who name at the same moment get no signal of both", {
  skip,
  timeout: 180_000,
}, async () => {
  const bus = "  Bus bus annotation (Placement(transformation(extent={{-10,-50},{10,-30}})));\n";
  const { ada, ben, close, errors, disk } = await twoOnRig(
    HUB["Lab/Rig.mo"]!.replace("  final parameter", (line) => bus + line),
  );
  try {
    const before = disk();
    const card = (page: Page) => page.getByRole("dialog", { name: "Name in the bus" });
    const field = (page: Page) => card(page).getByRole("textbox", { name: "Name in the bus" });
    /** The wire from this part's output to the bus, and its name typed. */
    const name = async (page: Page, part: string, as: string) => {
      await drag(page, await port(page, part, "y"), await port(page, "bus", "bus"));
      await field(page).fill(as);
    };
    const wire = (page: Page, id: string) => page.locator(`.react-flow__edge[data-id="${id}"]`);
    const named = () =>
      [...disk().matchAll(/^ {2}connect\((\w)\.y, bus\.(\w+)\);$/gm)].map(([, by, as]) => `${by} ${as}`);

    await name(ada, "b", "speed");
    await ada.keyboard.press("Enter");
    const one = before.replace("// one after the other\n", (line) => `${line}  connect(b.y, bus.speed);\n`);
    assert.ok(await until(() => disk() === one), disk());
    await wire(ben, "b.y|bus.speed").waitFor({ state: "attached" });
    await wire(ada, "b.y|bus.speed").waitFor({ state: "attached" });
    await ada.keyboard.press("ControlOrMeta+z");
    assert.ok(await until(() => disk() === before), `Ctrl Z leaves\n${disk()}`);
    await wire(ben, "b.y|bus.speed").waitFor({ state: "detached" });
    await wire(ada, "b.y|bus.speed").waitFor({ state: "detached" });

    // the two don't always press before either hears of the other: a few times over, they do
    for (let round = 1; round <= 5; round++) {
      const as = `s${round}`;
      await Promise.all([name(ada, "b", as), name(ben, "c", as)]);
      await Promise.all([ada, ben].map((page) => page.keyboard.press("Enter")));
      // one has the name, and the card is back for the other
      const asked = () => Promise.all([ada, ben].map((page) => card(page).isVisible()));
      const one = async () =>
        named().length === round && named().at(-1)!.endsWith(` ${as}`) && new Set(await asked()).size === 2;
      assert.ok(await until(one), `round ${round}, asked again: ${await asked()}\n${disk()}`);
      const [asks, by] = named().at(-1)!.startsWith("b") ? [ben, "b.y"] : [ada, "c.y"];
      await card(asks).getByText(`${as} comes from ${by} already`).waitFor();
      assert.equal(await field(asks).inputValue(), as);
      assert.equal(await card(asks).getByRole("button", { name: "Connect" }).isDisabled(), true);
      await asks.keyboard.press("Escape");
      await card(asks).waitFor({ state: "detached" });
      // and each one's diagram, which is read again a moment after the text, has the one wire of that name
      const ids = (page: Page) =>
        page
          .locator(`.react-flow__edge[data-id$="|bus.${as}"]`)
          .evaluateAll((all) => all.map((e) => (e as HTMLElement).dataset.id).join());
      const alone = async () => (await ids(ada)) === `${by}|bus.${as}` && (await ids(ben)) === `${by}|bus.${as}`;
      assert.ok(await until(alone), `round ${round}: Ada sees ${await ids(ada)}, Ben ${await ids(ben)}`);
    }
    assert.deepEqual(await seen(ben), await seen(ada));
    assert.deepEqual(errors(), []);
  } finally {
    await close();
  }
});

test("an inherited shape of an icon is changed and saved, and the class's own after it", {
  skip,
  timeout: 120_000,
}, async () => {
  const { ada, ben, close, errors, file: rig } = await twoOnRig();
  const file = path.join(path.dirname(rig), "Part.mo");
  const disk = () => fs.readFileSync(file, "utf8");
  /** Chooses the shape at that place of the plate, in percent, makes its line red, and saves. */
  const reddenAndSave = async (p: Page, x: number, y: number) => {
    const box = (await p.locator(".icon-stage").boundingBox())!;
    await p.mouse.click(box.x + (box.width * x) / 100, box.y + (box.height * y) / 100);
    await p.getByRole("radio", { name: "stroke: red" }).click();
    await p.waitForFunction(() => document.title.startsWith("● "));
    await p
      .getByRole("button", { name: /^Saved?$/ })
      .first()
      .click();
    await p.waitForFunction(() => !document.title.startsWith("● "));
  };
  try {
    for (const page of [ada, ben]) {
      await page.locator('.file-row[data-path$="/Part.mo"]').click();
      await page.getByRole("radio", { name: "Icon", exact: true }).click();
      await page.locator(".icon-stage ellipse").waitFor();
    }
    await reddenAndSave(ada, 30, 50); // the line of Base
    const red = /Line\(points = \{\{-50, 0\}, \{50, 0\}\}, color = \{(?!0, 0, 0)/;
    assert.ok(await until(() => red.test(disk())), disk());
    await reddenAndSave(ben, 50, 40); // the class's own ellipse, by the other one
    assert.ok(await until(() => /Ellipse\(.*lineColor=\{(?!0,0,0)/.test(disk())), disk());
    assert.match(disk(), red);
    assert.equal(disk().match(/Line\(/g)?.length, 1, disk());
    assert.deepEqual(errors(), []);
  } finally {
    await close();
  }
});

test("the icon one draws is in the file and on the other's screen, with everything else as it was", {
  skip,
  timeout: 120_000,
}, async () => {
  const { ada, ben, close, errors, file: rig } = await twoOnRig();
  const file = path.join(path.dirname(rig), "Amp.mo");
  const disk = () => fs.readFileSync(file, "utf8");
  const before = disk();
  const stage = (p: Page) => p.locator(".icon-stage");
  const shapes = (p: Page) => stage(p).locator("rect:not(.icon-port):not(.studio-look-sel-box):not(.icon-handle)");
  const at = async (p: Page, x: number, y: number) => {
    const box = (await stage(p).boundingBox())!;
    return { x: box.x + box.width * acrossIcon(x), y: box.y + (box.height * y) / 100 };
  };
  const box = async (p: Page, from: [number, number], to: [number, number]) => {
    await p.getByRole("button", { name: "rect", exact: true }).first().click();
    await drag(p, await at(p, ...from), await at(p, ...to));
    await p.getByRole("button", { name: "select", exact: true }).first().click();
  };
  const save = async (p: Page) => {
    await p
      .getByRole("button", { name: /^Saved?$/ })
      .first()
      .click();
    await p.waitForFunction(() => !document.title.startsWith("● "));
  };
  const PLATE = "Rectangle(extent = {{-100, 100}, {100, -100}})";
  try {
    for (const page of [ada, ben]) {
      await page.locator('.file-row[data-path$="/Amp.mo"]').click();
      await page.getByRole("radio", { name: "Icon", exact: true }).click();
      await shapes(page).first().waitFor();
    }
    // a rectangle, and a pin somewhere else: saved, it is in the file beside the plate, and Ben has it
    const unsaved = (p: Page, is: boolean) => until(async () => (await p.title()).startsWith("●") === is);
    await box(ada, [20, 20], [60, 40]);
    assert.ok(await unsaved(ada, true), "drawn, not saved");
    assert.equal(disk(), before);
    // Ctrl Z takes back what isn't saved, and Ctrl Shift Z brings it again (#610)
    await ada.waitForTimeout(400);
    await ada.keyboard.press("ControlOrMeta+z");
    assert.ok((await until(async () => (await shapes(ada).count()) === 1)) && (await unsaved(ada, false)));
    await ada.keyboard.press("ControlOrMeta+Shift+z");
    assert.ok((await until(async () => (await shapes(ada).count()) === 2)) && (await unsaved(ada, true)));
    const pin = (await stage(ada).locator(".icon-port").first().boundingBox())!;
    await drag(ada, { x: pin.x + pin.width / 2, y: pin.y + pin.height / 2 }, await at(ada, 1, 25));
    await save(ada);
    const one = /, Rectangle\(extent = \{\{-60, 20\}, \{20, 60\}\}, .*\)(?=\}\)\);)/;
    assert.ok(await until(() => one.test(disk())), disk());
    const drawn = disk();
    const pinned = ", iconTransformation(origin = {-100, 50}, extent = {{-10, -10}, {10, 10}})";
    assert.equal(drawn.replace(one, "").replace(pinned, ""), before, "nothing else changed");
    assert.ok(await until(async () => (await shapes(ben).count()) === 2), "Ben sees it");

    // Ctrl Z has nothing here now: a saved icon is a step of the text, and the diagram's steps aren't seen
    await ada.keyboard.press("ControlOrMeta+z");
    await ada.waitForTimeout(500);
    assert.equal(disk(), drawn);

    // both move the same shape: the second to save is told, and saves again to keep their own
    const move = async (p: Page, by: number) => drag(p, await at(p, 20, 30), await at(p, 20, 30 + by)); // by its edge: it has no fill
    await box(ada, [5, 60], [15, 80]);
    await ada.waitForTimeout(400);
    await move(ada, 20);
    await move(ben, 40);
    await save(ben);
    const bens = disk();
    assert.notEqual(bens, drawn);
    await ada
      .getByRole("button", { name: /^Saved?$/ })
      .first()
      .click();
    await ada.getByText(/Not saved: somebody else changed the same shapes/).waitFor();
    assert.equal(disk(), bens);
    // hers are steps over his by now: the move taken back, the shape is where he has it
    const places = (p: Page) =>
      shapes(p).evaluateAll((all) => all.map((e) => `${e.getAttribute("x")} ${e.getAttribute("y")}`));
    const [his, hers] = [await places(ben), await places(ada)];
    assert.equal(hers.length, 3);
    await ada.keyboard.press("ControlOrMeta+z");
    assert.ok(await until(async () => (await places(ada)).slice(0, 2).join() === his.join()), `${await places(ada)}`);
    assert.equal((await places(ada))[2], hers[2], "what she drew before it stays");
    await ada.keyboard.press("ControlOrMeta+Shift+z");
    assert.ok(await until(async () => (await places(ada)).join() === hers.join()), `${await places(ada)}`);
    await save(ada);
    assert.ok(await until(() => disk() !== bens));
    assert.equal((disk().match(/Rectangle\(/g) ?? []).length, 3);
    assert.ok(disk().includes(PLATE));

    // in the text it is a step like any other
    await ada.getByRole("radio", { name: "Text", exact: true }).click();
    await ada.locator(".cm-content").first().click();
    await ada.keyboard.press("ControlOrMeta+z");
    assert.ok(await until(() => disk() === bens), disk());
    assert.deepEqual(errors(), []);
  } finally {
    await close();
  }
});

test("a parameter gets another name while an icon that says it is drawn and not saved: the icon follows", {
  skip,
  timeout: 90_000,
}, async () => {
  const { ada, ben, close, errors, file } = await twoOnRig();
  const disk = () => fs.readFileSync(path.join(file, "../Sense.mo"), "utf8");
  const layer = (p: Page) => p.locator('[aria-label="Layers"] > .item-row').first();
  const rename = async (p: Page, from: string, to: string) => {
    await openVariable(p, from);
    await p.getByLabel(`Name of ${from}`, { exact: true }).fill(to);
    await p.keyboard.press("Enter");
    assert.ok(await until(() => disk().includes(`Real ${to}=1`)), disk());
    await p.locator(".modelvars .var-row-name b", { hasText: to }).waitFor();
  };
  try {
    const before = disk();
    for (const page of [ada, ben]) {
      await page.locator('.file-row[data-path$="/Sense.mo"]').click();
      await page.getByRole("radio", { name: "Icon", exact: true }).click();
      await layer(page).waitFor();
    }
    // Ada draws on it, and gives k another name before she saves; then Ben does
    await layer(ada).click();
    await ada.getByRole("radio", { name: "stroke: red" }).click();
    for (const page of [ada, ben]) await page.keyboard.press("Alt+v"); // the Diagram, on the panel's Variables side
    await rename(ada, "k", "gain");
    await rename(ben, "gain", "rate");
    await ada.locator(".modelvars .var-row-name b", { hasText: "rate" }).waitFor();
    await ada.keyboard.press("ControlOrMeta+s");
    await ada.waitForFunction(() => !document.title.startsWith("● "));
    const now = before.replace("Real k=1", "Real rate=1").replace('"k = %k")', '"k = %rate", textColor={185, 28, 28})');
    assert.ok(await until(() => disk() === now), disk());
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
    // her page reads the file again a moment after a move, later on a busy machine, and can't once a half line is in
    // it: what it has read is waited for first. A dragged part stands where it was let go until then; a part chosen and
    // let be again has each stand where the page has it
    await node(ada, "a").click({ position: { x: 16, y: 6 } });
    await bare(ada);
    assert.ok(await read(), "Ada's diagram has her last move as the file does");

    // a line half typed: the diagram takes no change, says why, and is as it was
    await ben.keyboard.press("Enter");
    await type(ben, "Real slow");
    assert.ok(await until(() => disk().includes("Real slow")));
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

test("a move saved while the other types is not said to be unsaved; one the hub doesn't answer is", {
  skip,
  timeout: 90_000,
}, async () => {
  const { ada, ben, close, errors, disk } = await twoOnRig();
  try {
    const place = () => /(?<=Amp c annotation \()[^;]*/.exec(disk())![0];
    const unsaved = ada.getByRole("alert").filter({ hasText: "Not in the file yet: the shared hub doesn't answer" });
    // her window has his words: in its text, which stays behind the diagram
    const has = (words: string) =>
      ada.waitForFunction((w) => document.querySelector(".stage-text .cm-content")?.textContent?.includes(w), words);
    await openText(ben, "Rig.mo");
    await typeAfter(ben, "// by hand", "// Ben");
    await has("// Ben");

    /** Her next Save is held, on its way back or there, until he has typed `words`; then answered or lost. */
    const moveWhileHeTypes = async (way: "answer" | "request", words: string) => {
      let ask!: () => void, go!: () => void;
      const asked = new Promise<void>((done) => (ask = done));
      const typed = new Promise<void>((done) => (go = done));
      await ada.route(
        "**/live/save",
        async (route) => {
          const response = way === "answer" ? await route.fetch() : undefined;
          ask();
          await typed;
          await (response ? route.fulfill({ response }) : route.abort());
        },
        { times: 1 },
      );
      await move(ada, "c", 60);
      await asked;
      await type(ben, words);
      await has(words);
      go();
    };

    const before = place();
    await moveWhileHeTypes("answer", " types on");
    // taken back after the move is done with: what it said has been said by then
    await ada.locator(".canvas").focus();
    await ada.keyboard.press("ControlOrMeta+z");
    assert.ok(await until(() => place() === before), "Ctrl Z takes the move back");
    assert.equal(await unsaved.count(), 0, "the hub has the move");
    assert.ok(disk().includes("// Ben types on"));
    assert.deepEqual(errors(), []);

    await moveWhileHeTypes("request", " and on");
    await unsaved.waitFor();
  } finally {
    await close();
  }
});

test("each sees where the other is on the diagram, and what they picked", { skip, timeout: 90_000 }, async () => {
  const { ada, ben, close, errors } = await twoOnRig();
  try {
    await node(ada, "a").click({ position: { x: 16, y: 6 } });
    await ben.locator(".pb-peer-pointer", { hasText: "Ada" }).waitFor();
    await ben.locator('.pb-peer-selection[data-block="a"]').waitFor();
    assert.equal(await ada.locator(".pb-peer").count(), 0, "nobody sees their own");
    await node(ben, "c").hover();
    await ada.locator(".pb-peer-pointer", { hasText: "Ben" }).waitFor();
    // in the text she is there, and no more here
    await ada.getByRole("radio", { name: "Text" }).click();
    await ben.locator(".pb-peer").waitFor({ state: "detached" });
    assert.deepEqual(errors(), []);
  } finally {
    await close();
  }
});

test("the host's change of a right reaches a page at once, and nothing that was drawn or typed is lost", {
  skip,
  timeout: 180_000,
}, async () => {
  const { ada, ben, front, close, errors, disk } = await twoOnRig(undefined, () => "run");
  try {
    const simulate = ben.locator(".notch-full").getByRole("button", { name: "Simulate", exact: true });
    assert.equal(await simulate.isDisabled(), false);
    const agreed = () => until(async () => (await seen(ada)).join() === (await seen(ben)).join());

    // taken away while a part is dragged, and the part let go while nothing of Ben's gets through
    const box = (await node(ben, "c").boundingBox())!;
    const at = { x: box.x + box.width / 2, y: box.y + 6 };
    await ben.mouse.move(at.x, at.y);
    await ben.mouse.down();
    await ben.mouse.move(at.x, at.y + 40, { steps: 5 });
    front.say("Ben", "edit", 3000);
    await ben.mouse.move(at.x, at.y + 80, { steps: 5 });
    await ben.mouse.up();
    const moved = /Amp c annotation \(Placement\(transformation\(extent=\{\{50,-\d+\},\{70,-\d+\}\}/;
    assert.ok(await until(() => moved.test(disk())), `the move is lost:\n${disk()}`);
    assert.ok(await until(() => simulate.isDisabled()), "Simulate greys without a reload");
    assert.ok(await agreed(), "Ada has the move too");

    // given back while half a line is typed
    await ben.getByRole("radio", { name: "Text" }).click();
    assert.ok(await until(async () => (await textSeen(ben)) === disk()), "Ben's text");
    await lineAfter(ben, "a.u = arm*time");
    await type(ben, "// half a li");
    front.say("Ben", "run", 3000);
    await type(ben, "ne, and its end");
    assert.ok(await until(() => disk().includes("// half a line, and its end")), disk());
    assert.ok(await until(async () => !(await simulate.isDisabled())), "Simulate is back without a reload");
    assert.ok(await until(async () => (await textSeen(ben)) === disk()), "Ben sees what the file holds");
    assert.equal(disk().split("half a li").length, 2, "and once");
    assert.deepEqual(errors(), []);
  } finally {
    await close();
  }
});
