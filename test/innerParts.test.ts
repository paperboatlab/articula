// End to end in a browser: a part that the others of its model look for by its name has that name when it is added, and is
// written `inner` in the model's own file, where nothing else changes: MultiBody's World is `world`, without which no
// multibody part finds it (#643). Needs the built page (npm run build), the built server (npm run build:server), omc
// (paperboat's omc runtime) with the library, and a Chrome or Chromium; skipped without.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { skipServer, startApp, tempDir } from "./browser.ts";

const skip = skipServer("innerParts.test.ts", { omc: true });

const DROP = `model Drop "A body that falls" // by hand
  import MB = Modelica.Mechanics.MultiBody;
  MB.Parts.Body body(m=1, r_CM={0,0,0})  annotation (Placement(transformation(extent={{20,-10},{40,10}}))); // the ball
  constant Real g=9.81;
  Real h=body.frame_a.r_0[2];
  function twice
    input Real   x;
    output Real y=2*x;
  end twice;
end Drop;
`;

test("a World is added as the `world` its parts look for, and the rest of the file stays as it was", {
  skip,
  timeout: 180_000,
}, async () => {
  const tmp = tempDir("articula-inner-");
  const work = path.join(tmp, "work");
  fs.mkdirSync(work);
  const file = path.join(work, "Drop.mo");
  fs.writeFileSync(file, DROP);
  const disk = () => fs.readFileSync(file, "utf8");
  const { page, close } = await startApp(file, tmp);
  try {
    page.setDefaultTimeout(30_000);
    const node = (name: string) => page.locator(`.react-flow__node[data-id="${name}"]`);
    await node("body").waitFor({ timeout: 90_000 });
    const saved = async () => {
      await page.locator(".canvas").focus();
      await page.keyboard.press("ControlOrMeta+s");
      for (let i = 0; i < 80 && (await page.title()).startsWith("●"); i++) await page.waitForTimeout(250);
      assert.equal(await page.title(), "Drop.mo · Articula");
      return disk();
    };
    const addWorld = async () => {
      await page.locator(".canvas").focus();
      await page.keyboard.press("/");
      await page.keyboard.type("World");
      await page.locator("[role=option]", { hasText: "MultiBody" }).first().waitFor();
      await page.keyboard.press("Enter");
    };
    /** The file without the parts of the class World: their names, and what is left. */
    const worlds = (text: string) => {
      const names: string[] = [];
      const rest = text.replace(
        /^ {2}inner Modelica\.Mechanics\.MultiBody\.World (\w+) annotation\(\n.*\n/gm,
        (_, name) => (names.push(name), ""),
      );
      return { names, rest };
    };

    await addWorld();
    await node("world").waitFor();
    assert.deepEqual(worlds(await saved()), { names: ["world"], rest: DROP });

    // the name is taken: another gets a name as every part does, also a copy
    await addWorld();
    await node("W1").waitFor();
    await node("world").click();
    await page.keyboard.press("ControlOrMeta+d");
    await node("W2").waitFor();
    assert.deepEqual(worlds(await saved()), { names: ["world", "W1", "W2"], rest: DROP });

    // taken back and made again it is `inner` still. The layout isn't compared: an undo past a save, and a redo, write
    // the file in omc's (an older fault, of every part)
    const press = async (keys: string, name: string, state: "visible" | "detached") => {
      await page.locator(".canvas").focus();
      await page.keyboard.press(keys);
      await node(name).waitFor({ state });
    };
    for (const name of ["W2", "W1", "world"]) await press("ControlOrMeta+z", name, "detached");
    assert.doesNotMatch(await saved(), /World/);
    await press("ControlOrMeta+Shift+z", "world", "visible");
    assert.match(await saved(), /^ {2}inner Modelica\.Mechanics\.MultiBody\.World world /m);
  } finally {
    await close();
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
