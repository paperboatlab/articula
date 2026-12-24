// The host of a shared hub in Articula's own window on it, with a guest in the same file: what the host draws is saved
// into the file as the guest has it by then, neither is asked which to keep, and each sees the other's work.
// Needs: the app shared (share/), the server's guest rules, the live routes and live text.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { launch, serverEnv, startServer, tempDir } from "../browser.ts";
import { startFront } from "./front.ts";
import { needs } from "./needs.ts";
import { signIn } from "./people.ts";
import { openText, textSeen, typeAfter, until } from "./text.ts";

const RIG = `model Rig "Two gains"
  // by hand
  Amp a(k=2)  annotation (Placement(transformation(extent={{-70,10},{-50,30}}))); // the first
  Amp b annotation (Placement(transformation(extent={{-10,10},{10,30}})));
end Rig;
`;

test("the host's window saves a drawing beside what a guest typed meanwhile", {
  skip: needs("share", "guestRules", "liveRoutes", "liveText"),
  timeout: 90_000,
}, async (t) => {
  const tmp = tempDir("articula-shared-host-");
  const root = path.join(tmp, "Furuta Lab");
  fs.mkdirSync(path.join(root, ".paperboat"), { recursive: true });
  fs.writeFileSync(path.join(root, ".paperboat/hub.toml"), `name = "Furuta Lab"\n`);
  fs.writeFileSync(path.join(root, "Amp.mo"), `block Amp "A gain"\n  parameter Real k = 1;\nend Amp;\n`);
  const file = path.join(root, "Rig.mo");
  fs.writeFileSync(file, RIG);
  const disk = () => fs.readFileSync(file, "utf8");
  const front = await startFront(root);
  const own = await startServer(file, serverEnv(tmp));
  const browser = await launch();
  try {
    const host = await (await browser.newContext({ viewport: { width: 1280, height: 800 } })).newPage();
    await host.goto(own.url);
    const part = host.locator('.react-flow__node[data-id="b"]');
    await part.waitFor({ timeout: 60_000 });
    await host.waitForTimeout(500); // the view is fitted to the model once
    const { page: ben, errors } = await signIn(browser, front, "Ben");
    await openText(ben, "Rig.mo");

    // the host moves a part, and saves while Ben types
    const unsaved = async () => (await host.title()).startsWith("●");
    for (let tries = 1; !(await unsaved()); tries++) {
      const box = (await part.boundingBox())!;
      const at = { x: box.x + box.width / 2, y: box.y + 6 };
      await host.mouse.move(at.x, at.y);
      await host.mouse.down();
      await host.mouse.move(at.x, at.y + 80, { steps: 8 });
      await host.mouse.up();
      if (await until(unsaved, 5000)) break;
      // the drag did nothing: what the window shows then, to tell why
      const now = JSON.stringify([box, await part.boundingBox(), await host.locator("body").innerText()]);
      t.diagnostic(`drag ${tries} left nothing unsaved: ${now}`);
      assert.ok(tries < 3, "the host's window has it unsaved");
    }
    const typing = typeAfter(ben, "// by hand", "// Ben types this while the host saves what was moved");
    assert.ok(await until(() => disk().includes("// Ben types")));
    await host.keyboard.press("ControlOrMeta+s");
    assert.ok(await until(async () => !(await host.title()).startsWith("●")), "saved, and nobody was asked");
    await typing;

    const line = "// Ben types this while the host saves what was moved";
    assert.ok(await until(() => disk().includes(line)));
    const place = /(?<=Amp b annotation \()[^;]*/;
    assert.equal(
      disk().replace(place, ""),
      RIG.replace("// by hand\n", (own) => `${own}  ${line}\n`).replace(place, ""),
      "the typing and the move, and nothing else",
    );
    assert.match(place.exec(disk())![0], /^Placement\(transformation\(extent=\{\{-10,-\d+\},\{10,-?\d+\}\}\)\)\)$/);
    await until(async () => (await textSeen(ben)) === disk());
    assert.equal(await textSeen(ben), disk());

    // a part Ben adds is on the host's diagram with the host's next save
    await typeAfter(ben, "Amp b annotation", "Amp c;");
    assert.ok(await until(() => disk().includes("Amp c;")));
    await part.click({ position: { x: 16, y: 6 } });
    await host.keyboard.press("r");
    await host.keyboard.press("ControlOrMeta+s");
    await host.locator('.react-flow__node[data-id="c"]').waitFor();
    assert.ok(await until(() => /Amp b annotation \(.*rotation = 270/.test(disk())), disk());
    assert.ok(disk().includes("Amp c;"));
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
    own.process.kill();
    await front.close();
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
