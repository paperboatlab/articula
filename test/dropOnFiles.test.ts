// End to end in a browser: files and folders dropped from outside onto the Files tree are written by the server into the
// folder under the pointer, never over one that is there, and Undo takes them away. Needs the built page (npm run build),
// the built server (npm run build:server) and a Chrome or Chromium; skipped without. No omc: nothing opens a model.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { skipServer, startApp, tempDir } from "./browser.ts";

const skip = skipServer("dropOnFiles.test.ts");

test("files and a folder dropped on Files from this computer are copied in, and Undo takes them away", {
  skip,
  timeout: 300_000,
}, async () => {
  const tmp = tempDir("articula-drop-");
  const work = path.join(tmp, "work"),
    outside = path.join(tmp, "outside");
  const at = (rel: string) => path.join(work, rel);
  fs.mkdirSync(at("meshes"), { recursive: true });
  fs.writeFileSync(at("meshes/motor.stl"), "the one there");
  fs.writeFileSync(at("meshes/README.md"), "beside it"); // two in it, so its row is not joined with a folder inside
  fs.mkdirSync(path.join(outside, "parts/drawings"), { recursive: true });
  fs.writeFileSync(path.join(outside, "motor.stl"), "the one dropped");
  // more than one part of a file, which the server takes one request after another
  const mesh = Buffer.alloc(5 * 1024 * 1024 + 7, "s");
  fs.writeFileSync(path.join(outside, "scan.stl"), mesh);
  fs.writeFileSync(path.join(outside, "Pendulum.mo"), "model Pendulum\nend Pendulum;\n");
  for (let i = 0; i < 100; i++) fs.writeFileSync(path.join(outside, "parts", `part-${i}.stl`), `${i}`);
  fs.writeFileSync(path.join(outside, "parts/drawings/base.png"), "png");
  const { page, close } = await startApp(work, tmp);
  try {
    const row = (p: string) => page.locator(`.side-files [role=treeitem][data-path="${p}"]`);
    await row(at("meshes")).waitFor({ timeout: 120_000 });
    const cdp = await page.context().newCDPSession(page);
    const drop = async (names: string[], on: string) => {
      const box = (await row(on).boundingBox())!;
      const where = { x: box.x + 40, y: box.y + box.height / 2 };
      const data = { items: [], files: names.map((n) => path.join(outside, n)), dragOperationsMask: 1 };
      for (const type of ["dragEnter", "dragOver", "drop"] as const)
        await cdp.send("Input.dispatchDragEvent", { type, ...where, data });
    };
    await drop(["motor.stl", "scan.stl", "Pendulum.mo"], at("meshes"));
    await page.locator(".toast", { hasText: "3 files added to meshes" }).waitFor({ timeout: 60_000 });
    assert.equal(fs.readFileSync(at("meshes/motor 2.stl"), "utf8"), "the one dropped");
    assert.equal(fs.readFileSync(at("meshes/motor.stl"), "utf8"), "the one there");
    assert.ok(fs.readFileSync(at("meshes/scan.stl")).equals(mesh));
    await row(at("meshes/Pendulum.mo")).and(page.locator("[aria-selected=true]")).waitFor();
    assert.deepEqual(
      fs.readdirSync(at("meshes")).filter((n) => n.startsWith(".")),
      [],
      "no half is left",
    );
    if (process.env.PB_SHOTS)
      for (const theme of ["light", "dark"] as const) {
        await page.emulateMedia({ colorScheme: theme });
        await page.waitForTimeout(500);
        await page.screenshot({ path: path.join(process.env.PB_SHOTS, `articula-dropped-${theme}.png`) });
      }
    await page.locator(".toast", { hasText: "3 files added" }).getByRole("button", { name: "Undo" }).click();
    await row(at("meshes/motor 2.stl")).waitFor({ state: "detached" });
    for (const gone of ["meshes/motor 2.stl", "meshes/scan.stl", "meshes/Pendulum.mo"])
      assert.ok(!fs.existsSync(at(gone)));
    await drop(["parts"], at("meshes"));
    await page.locator(".toast", { hasText: "parts added to meshes" }).waitFor({ timeout: 120_000 });
    await row(at("meshes/parts")).and(page.locator("[aria-selected=true]")).waitFor();
    assert.equal(fs.readdirSync(at("meshes/parts")).length, 101);
    assert.equal(fs.readFileSync(at("meshes/parts/drawings/base.png"), "utf8"), "png");
    await page.locator(".toast", { hasText: "parts added" }).getByRole("button", { name: "Undo" }).click();
    await row(at("meshes/parts")).waitFor({ state: "detached" });
    assert.ok(!fs.existsSync(at("meshes/parts")));
  } finally {
    await close();
  }
});
