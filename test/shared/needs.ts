// What a scenario needs before it can run: the parts of live editing this checkout has, then the tools this computer
// has. A part that isn't here yet skips the scenario. With ARTICULA_SHARED_STRICT (CI) a missing tool fails it
// instead, so no scenario goes unrun there without anyone seeing.
import fs from "node:fs";
import path from "node:path";
import { chrome, dist, hasOmc, root, serverBin } from "../browser.ts";

const read = (file: string) =>
  fs.existsSync(path.join(root, file)) ? fs.readFileSync(path.join(root, file), "utf8") : "";
/** Every TypeScript source under `dir` in one text, `without` one folder of it. */
const sources = (dir: string, without?: string) =>
  fs.existsSync(path.join(root, dir))
    ? fs
        .readdirSync(path.join(root, dir), { recursive: true, encoding: "utf8" })
        .filter((file) => /\.tsx?$/.test(file) && !(without && file.startsWith(without)))
        .map((file) => read(path.join(dir, file)))
        .join("\n")
    : "";

/** Each part, with how this checkout shows it has it. */
const parts = {
  share: ["the app opened to a shared hub (share/gateway.ts)", () => read("share/gateway.ts") !== ""],
  guestRules: ["the guest rules in the server", () => /shared\.hpp/.test(read("server/src/server.cpp"))],
  liveRoutes: ["the live routes in share/", () => sources("share").includes("@paperboatlab/collab/file")],
  liveText: ["live text in the Text view", () => /\buseLiveFile\b/.test(sources("src", "live"))],
} satisfies Record<string, [string, () => boolean]>;

export type Part = keyof typeof parts;
export const has = (part: Part) => parts[part][1]();

/** The `skip` of a scenario that needs `wanted`: why it can't run here, or false when it can. */
export function needs(...wanted: Part[]): string | false {
  const missing = wanted.filter((part) => !has(part));
  if (missing.length) return `not in this checkout yet: ${missing.map((part) => parts[part][0]).join("; ")}`;
  const lacks = !fs.existsSync(path.join(dist, "main.js"))
    ? "no dist/ (npm run build)"
    : !fs.existsSync(serverBin)
      ? "no server (npm run build:server)"
      : !hasOmc()
        ? "no omc (paperboat's omc runtime)"
        : !chrome && "no Chrome (set CHROME)";
  if (lacks && process.env.ARTICULA_SHARED_STRICT) throw new Error(lacks);
  return lacks;
}
