// The stand-in for the server the browser tests open Tank against (narrow.test.ts, topbar.test.ts): Playwright's routes
// give the page its files from dist/ and, on the WebSocket, the replies an open of a small model Tank gets, so a test
// needs neither omc nor the server.
import fs from "node:fs";
import path from "node:path";
import type { Page, WebSocketRoute } from "playwright-core";

export const TANK = "model Tank\n  Real h(start = 1);\nequation\n  der(h) = -h;\nend Tank;\n";
const TYPES: Record<string, string> = {
  ".html": "text/html",
  ".js": "text/javascript",
  ".css": "text/css",
  ".woff2": "font/woff2",
  ".woff": "font/woff",
  ".ttf": "font/ttf",
  ".webp": "image/webp",
  ".png": "image/png",
  ".svg": "image/svg+xml",
};

/** The server's reply to a request, as it answers for a folder /w holding Tank.mo with Tank open (articula/0). */
export function reply(m: { op: string; expr?: string }): unknown {
  const omc = m.op === "omc" ? (m.expr ?? "") : null;
  if (omc !== null) {
    if (/^getClassRestriction/.test(omc)) return '"model"';
    if (/Count\(/.test(omc)) return "0";
    if (/^getErrorString/.test(omc)) return '""';
    return "{}"; // no parts, no wires, no parameters; getModelInstance's {} makes it read them call by call
  }
  switch (m.op) {
    case "open":
      return { file: "/w/Tank.mo", model: "Tank", workspace: { kind: "folder", root: "/w", name: "w" } };
    case "workspace":
      return { kind: "folder", root: "/w", name: "w" };
    case "tree":
      return {
        root: "/w",
        entries: [{ name: "Tank", path: "/w/Tank.mo", kind: "class", classKind: "model", depth: 0 }],
      };
    case "read_file":
      return { text: TANK };
    case "parse_text":
      return { messages: [] };
    case "check_model":
      return {
        reply:
          "Check of Tank completed successfully.\nClass Tank has 1 equation(s) and 1 variable(s).\n1 of these are trivial equation(s).",
        messages: [],
      };
    case "instantiate_model":
      return { text: TANK.replace("model", "class").replace("start = 1", "start = 1.0"), messages: [] };
    case "class_uses":
      return { uses: [], left: [] };
    case "trash_list":
      return { list: [], keep: null };
    case "recent":
      return { version: 1, recent: [] };
    case "config":
      return { text: null };
    case "apps":
    case "uses":
    case "components":
    case "examples":
    case "runs":
      return [];
    case "boards": // a folder without one
      return { files: [], bad: [], failing: [], dir: ".articula/boards", scratch: false };
    case "parts": // of the library
      return { names: ["Modelica.Electrical.Analog.Basic.Resistor"] };
    case "library_parts": // none installed
      return { libraries: [] };
    case "folder_parts": // Tank is the folder's only class
      return { parts: [["Tank", ""]], holds: {} };
    case "git":
    case "hubs":
      return null;
    default:
      return {}; // settings, icon, …
  }
}

/** What `respond` gives for a request the test answers itself, on the socket, or never. */
export const HELD = Symbol("held");

/** Opens http://articula.test/ in `page` with Tank open, its files from `dist`; resolves once the stage shows (`shown`
 *  false: at once, for a test that holds the reading). `socket` hears each connection the page makes, for what the
 *  server says of itself. */
export async function openTank(
  page: Page,
  dist: string,
  respond: (m: { id: number; op: string; expr?: string }) => unknown = reply,
  query = "",
  socket: (ws: WebSocketRoute) => void = () => {},
  shown = true,
) {
  await page.route("http://articula.test/**", (r) => {
    const p = new URL(r.request().url()).pathname,
      f = path.join(dist, p === "/" ? "index.html" : p);
    return fs.existsSync(f)
      ? r.fulfill({ body: fs.readFileSync(f), contentType: TYPES[path.extname(f)] ?? "application/octet-stream" })
      : r.fulfill({ status: 404 });
  });
  await page.routeWebSocket("ws://articula.test/", (ws) => {
    socket(ws);
    ws.send(JSON.stringify({ op: "status", state: "ready", version: "1.27.1", mode: "runtime" }));
    ws.onMessage((raw) => {
      const m = JSON.parse(String(raw)) as { id: number; op: string; expr?: string };
      if (m.id === undefined) return; // 0: asked on a connection of its own (`aside` in src/omc/omc.ts)
      const result = respond(m);
      if (result !== HELD) ws.send(JSON.stringify({ id: m.id, ok: true, result }));
    });
  });
  await page.goto(`http://articula.test/${query}`);
  if (shown) await page.locator('main.panel.stage[aria-label="Tank"]').waitFor({ timeout: 30_000 });
}
