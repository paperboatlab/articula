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

test("a dropped file over 2 GiB is refused at once, before any of it is sent", { skip, timeout: 300_000 }, async () => {
  const tmp = tempDir("articula-toobig-");
  const work = path.join(tmp, "work"),
    outside = path.join(tmp, "outside"),
    big = path.join(outside, "camera.mp4");
  fs.mkdirSync(path.join(work, "meshes"), { recursive: true });
  fs.writeFileSync(path.join(work, "meshes/README.md"), "beside it");
  fs.mkdirSync(outside, { recursive: true });
  // 2 GiB and a byte, a sparse file: nothing of it is on the disk
  fs.writeFileSync(big, "");
  fs.truncateSync(big, 2 ** 31 + 1);
  const { page, close } = await startApp(work, tmp);
  try {
    const meshes = page.locator(`.side-files [role=treeitem][data-path="${path.join(work, "meshes")}"]`);
    await meshes.waitFor({ timeout: 120_000 });
    let asked = 0;
    page.on("request", (r) => {
      if (r.url().includes("api/add?")) asked++;
    });
    const cdp = await page.context().newCDPSession(page);
    const box = (await meshes.boundingBox())!;
    const where = { x: box.x + 40, y: box.y + box.height / 2 };
    const data = { items: [], files: [big], dragOperationsMask: 1 };
    for (const type of ["dragEnter", "dragOver", "drop"] as const)
      await cdp.send("Input.dispatchDragEvent", { type, ...where, data });
    await page.locator(".toast", { hasText: "too large: 2 GiB at most" }).waitFor({ timeout: 60_000 });
    assert.equal(asked, 0, "nothing of it was sent");
    assert.ok(!fs.existsSync(path.join(work, "meshes/camera.mp4")));
  } finally {
    await close();
  }
});

test("a dropped .mo file or package folder whose name is taken is left out, and said; the rest goes in", {
  skip,
  timeout: 300_000,
}, async () => {
  const tmp = tempDir("articula-drop-class-");
  const work = path.join(tmp, "work"),
    outside = path.join(tmp, "outside");
  const at = (rel: string) => path.join(work, rel);
  const put = (file: string, text: string) => {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, text);
  };
  const tank = "model Tank\n  Real x = 1;\nend Tank;\n";
  put(at("plant/Tank.mo"), tank);
  put(at("plant/Motor.mo"), "model Motor\nend Motor;\n");
  put(at("plant/Lib/package.mo"), "package Lib\nend Lib;\n");
  put(at("plant/data/a.txt"), "the one there");
  put(at("plant/notes.txt"), "the one there");
  // as files come: a comment, `within` and words before the class
  const second = "// class Other\n/* model Other */\nwithin ;\nencapsulated partial model Tank\nend Tank;\n";
  put(path.join(outside, "Tank.mo"), second);
  put(path.join(outside, "Motor.mo"), "model Stator\nend Stator;\n"); // holds another class than its name
  put(path.join(outside, "Pump.mo"), "model Pump\nend Pump;\n");
  put(path.join(outside, "Lib/package.mo"), "package Lib\nend Lib;\n");
  put(path.join(outside, "Lib/Part.mo"), "within Lib;\nmodel Part\nend Part;\n");
  put(path.join(outside, "data/b.txt"), "dropped");
  put(path.join(outside, "notes.txt"), "dropped");
  const { page, close } = await startApp(work, tmp);
  try {
    const row = (p: string) => page.locator(`.side-files [role=treeitem][data-path="${p}"]`);
    await row(at("plant")).waitFor({ timeout: 120_000 });
    const cdp = await page.context().newCDPSession(page);
    const drop = async (names: string[]) => {
      // on the folder's own row, which may be open
      const box = (await row(at("plant")).boundingBox())!;
      const where = { x: box.x + 40, y: box.y + 8 };
      const data = { items: [], files: names.map((n) => path.join(outside, n)), dragOperationsMask: 1 };
      for (const type of ["dragEnter", "dragOver", "drop"] as const)
        await cdp.send("Input.dispatchDragEvent", { type, ...where, data });
    };
    const said = (name: string) =>
      `${name} was left out: this folder has a ${name} already. Rename one of the two to have both.`;
    await drop(["Tank.mo"]);
    const left = page.locator(".toast", { hasText: said("Tank.mo") });
    await left.waitFor({ timeout: 60_000 });
    // Learn more is the page of this reason, not that of "Couldn't add …"
    await left.getByRole("button", { name: "Learn more" }).click();
    const help = fs.readFileSync(path.join(process.cwd(), "dist/docs/reader/help.json"), "utf8");
    const [doc, heading] = (JSON.parse(help) as { help: Record<string, string> }).help[
      "articula.msg.drop-class"
    ]!.split("#");
    await page.waitForFunction((at) => {
      const frame = document.querySelector<HTMLIFrameElement>(".pb-docs-window:not(.closed) iframe");
      const where = frame?.contentWindow?.location;
      return !!where && `${where.pathname}${where.hash}` === at;
    }, `/docs/${doc}.html#${heading}`);
    // the guide's own key: the window's first one is gone once the guide is in it
    await page.frameLocator(".pb-docs-window iframe").getByRole("button", { name: "Close the docs (Esc)" }).click();
    if (process.env.PB_SHOTS)
      for (const theme of ["light", "dark"] as const) {
        await page.emulateMedia({ colorScheme: theme });
        await page.waitForTimeout(500);
        await page.screenshot({ path: path.join(process.env.PB_SHOTS, `articula-drop-left-out-${theme}.png`) });
      }
    await drop(["Lib", "Motor.mo", "Pump.mo", "data", "notes.txt"]);
    await page.locator(".toast", { hasText: "4 items added to plant" }).waitFor({ timeout: 60_000 });
    await page.locator(".toast", { hasText: said("Lib") }).waitFor();
    assert.deepEqual(fs.readdirSync(at("plant")).sort(), [
      "Lib",
      "Motor 2.mo",
      "Motor.mo",
      "Pump.mo",
      "Tank.mo",
      "data",
      "data 2",
      "notes 2.txt",
      "notes.txt",
    ]);
    assert.deepEqual(fs.readdirSync(at("plant/Lib")), ["package.mo"], "nothing of the folder left out went in");
    assert.equal(fs.readFileSync(at("plant/Tank.mo"), "utf8"), tank);
    assert.equal(fs.readFileSync(at("plant/data 2/b.txt"), "utf8"), "dropped");
  } finally {
    await close();
  }
});
