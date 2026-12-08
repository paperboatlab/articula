// Builds the page into dist/: the bundle (esbuild), its fonts, the app mark's frames (AppMark loads them
// beside the bundle) and index.html. `--watch` rebuilds on change.
import * as esbuild from "esbuild";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const dist = path.join(root, "dist");
fs.rmSync(dist, { recursive: true, force: true });
fs.mkdirSync(dist, { recursive: true });
fs.cpSync(path.join(root, "node_modules/@paperboatlab/ui/src/marks/articula"), path.join(dist, "marks/articula"), { recursive: true });
fs.writeFileSync(path.join(dist, "index.html"), `<!doctype html>
<html lang="en" data-app="articula">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Articula</title>
<link rel="icon" href="marks/articula/rest.webp">
<link rel="stylesheet" href="main.css">
</head>
<body><div id="root"></div><script type="module" src="main.js"></script></body>
</html>
`);
// the docs F1 and Learn more open (src/shell/docs.ts): this release's, when the commit is its tag (a release's build);
// else next, main's docs
const version = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8")).version;
let tag = process.env.GITHUB_REF_TYPE === "tag" ? process.env.GITHUB_REF_NAME ?? "" : "";
if (!tag) try { tag = execFileSync("git", ["describe", "--exact-match", "--tags", "HEAD"], { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim(); } catch { /* no tag here */ }
const docs = tag.replace(/-.*$/, "") === `v${version}` ? version : "next";
const options: esbuild.BuildOptions = {
  entryPoints: [path.join(root, "src/main.tsx")],
  bundle: true, format: "esm", outdir: dist, jsx: "automatic", target: "es2022", minify: !process.argv.includes("--watch"),
  sourcemap: true, loader: { ".woff2": "file", ".woff": "file", ".ttf": "file" }, assetNames: "fonts/[name]-[hash]", logLevel: "warning",
  define: { __DOCS__: JSON.stringify(docs) },
};
if (process.argv.includes("--watch")) { await (await esbuild.context(options)).watch(); console.log("watching src/ → dist/"); }
else await esbuild.build(options);
