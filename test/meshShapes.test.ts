// In a browser: a MultiBody shape whose shapeType is a file is drawn from it in the 3D view, in the file's own colours or
// else the shape's, the view fitted to it. One whose file isn't there or is damaged isn't drawn, and is said in the Console;
// a DXF file, which the page doesn't read, keeps its box. One in millimetres that counts as metres is said in the messages. Needs a Chrome or Chromium (set CHROME, or have one where Linux keeps it); skipped without.
import assert from "node:assert/strict";
import { once } from "node:events";
import fs from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import path from "node:path";
import { test } from "node:test";
import { pathToFileURL } from "node:url";
import type { Page } from "playwright-core";
import { buildPage, launch, need, shot, skipPage, tempDir } from "./browser.ts";

/** A box from the origin, `side` metres, as an STL's text: a file with no colour. */
function stl(side: number) {
  const at = (i: number) => [i & 1, (i >> 1) & 1, i >> 2].map((v) => v * side).join(" ");
  const faces = "023 031 457 476 015 054 267 273 046 062 137 175".split(" ");
  const facets = faces.map(
    (f) => `facet normal 0 0 0\nouter loop\n${[...f].map((c) => `vertex ${at(+c)}\n`).join("")}endloop\nendfacet\n`,
  );
  return `solid box\n${facets.join("")}endsolid box\n`;
}
const OBJ = `mtllib cap.mtl
v 0 0 0\nv 1 0 0\nv 1 1 0\nv 0 1 0
usemtl blue
f 1 2 3 4\nf 4 3 2 1
`;
const FILES: Record<string, string> = {
  "0/arm.stl": stl(1),
  "1/cap.obj": OBJ,
  "1/cap.mtl": "newmtl blue\nKd 0 0 1\n",
  "2/bad.stl": "solid nothing",
  "3/arm-mm.stl": stl(112.4),
};

/** What the view has for the run's messages, once every file is read. */
const listed = async (page: Page) =>
  (await page.waitForFunction(() => (window as unknown as { listed?: unknown[] }).listed)).jsonValue();

test("a shape that is a file is drawn from it, and one whose file isn't there is said in the Console", {
  skip: skipPage,
  timeout: 120_000,
}, async () => {
  const dir = tempDir("articula-mesh-");
  await buildPage("meshShapes", dir);
  // the kit's build module, from where it is: it finds the worker's source beside itself
  const build = pathToFileURL(need.resolve("@paperboatlab/ui/stage/build")).href;
  const { meshWorker } = (await import(build)) as typeof import("@paperboatlab/ui/stage/build");
  await meshWorker({ esbuild: need("esbuild"), outfile: path.join(dir, "mesh-worker.js") });
  const asked: string[] = [];
  const server = http.createServer((req, res) => {
    const url = new URL(req.url ?? "/", "http://x");
    if (url.pathname === "/api/shape-file") {
      const name = url.searchParams.get("name") ?? "";
      asked.push(name);
      return name in FILES ? res.end(FILES[name]) : res.writeHead(404).end();
    }
    const file = path.join(dir, path.basename(url.pathname));
    if (!fs.existsSync(file)) return res.writeHead(404).end();
    const type = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css" }[path.extname(file)];
    res.writeHead(200, { "content-type": type ?? "application/octet-stream" }).end(fs.readFileSync(file));
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const browser = await launch();
  try {
    const page = await browser.newPage({ viewport: { width: 820, height: 620 } });
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(String(e)));
    for (const theme of ["light", "dark"]) {
      asked.length = 0;
      await page.goto(`http://127.0.0.1:${(server.address() as AddressInfo).port}/page.html?theme=${theme}`);
      /** How much of the picture is of each colour: the arm in the shape's green, the cap in its own blue, a red box. */
      const drawn = () =>
        page.evaluate(() => {
          const c = document.querySelector<HTMLCanvasElement>(".viewport3d-scene canvas");
          if (!c?.width) return { green: 0, blue: 0, red: 0 }; // the scene isn't there yet
          const flat = document.createElement("canvas");
          [flat.width, flat.height] = [c.width, c.height];
          const g = flat.getContext("2d")!;
          g.drawImage(c, 0, 0);
          const { data } = g.getImageData(0, 0, c.width, c.height);
          let [green, blue, red] = [0, 0, 0];
          for (let i = 0; i < data.length; i += 4) {
            const [r, gr, b] = [data[i], data[i + 1], data[i + 2]];
            if (gr > 60 && gr > 1.6 * r && gr > 1.6 * b) green++;
            if (b > 60 && b > 1.6 * r && b > 1.6 * gr) blue++;
            if (r > 60 && r > 1.6 * gr && r > 1.6 * b) red++;
          }
          const all = data.length / 4;
          return { green: green / all, blue: blue / all, red: red / all };
        });
      let last = { green: 0, blue: 0, red: 0 };
      // fitted to the three that are drawn: were the other two counted, they would be specks
      for (const end = Date.now() + 30_000; Date.now() < end; await page.waitForTimeout(200)) {
        last = await drawn();
        if (last.green > 0.02 && last.blue > 0.01 && last.red > 0.005) break;
      }
      assert.ok(last.green > 0.02 && last.blue > 0.01 && last.red > 0.005, `${theme}: drawn ${JSON.stringify(last)}`);
      await shot(page, `mesh-shapes-${theme}`);
      assert.deepEqual([...asked].sort(), ["0/arm.stl", "1/cap.mtl", "1/cap.obj", "2/bad.stl"], "each file once");
      const said = await page.evaluate(() => (window as unknown as { said: [string, string][] }).said);
      assert.deepEqual(said.sort(), [
        ["error", "bad.shape isn't drawn from modelica://Lab/Resources/bad.stl: bad.stl is damaged or cut off."],
        ["error", "lost.shape isn't drawn from modelica://Lab/Resources/lost.stl: no file is there"],
        [
          "warn",
          "old.shape is drawn as a box and not from modelica://Lab/Resources/old.dxf: it is no 3D file of a kind shown here",
        ],
      ]);
      assert.deepEqual(await listed(page), [], "none of them is too large");
    }
    await page.goto(`http://127.0.0.1:${(server.address() as AddressInfo).port}/page.html?large=1`);
    assert.deepEqual(await listed(page), [
      {
        level: "warning",
        text: "arm-mm.stl is 112 m long: its numbers count as metres. With extra = 1 they are multiplied by length, width and height.",
      },
    ]);
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
    server.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
