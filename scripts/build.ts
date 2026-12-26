// Builds the page into dist/: the bundle (esbuild), its fonts, the app mark's frames (AppMark loads them
// beside the bundle) and index.html, and the guide (docs/) exported into dist/docs, which F1 opens with no connection
// (the kit's docsSite). `--watch` rebuilds the page on change, without the guide. share/gateway.mjs is built once.
import * as esbuild from "esbuild";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { docsSite } from "@paperboatlab/ui/docs-site";
import { docsVersion } from "@paperboatlab/ui/export/files";
import { guidePages } from "@paperboatlab/ui/guide-pages";
import { meshWorker } from "@paperboatlab/ui/stage/build";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const dist = path.join(root, "dist");
fs.rmSync(dist, { recursive: true, force: true });
fs.mkdirSync(dist, { recursive: true });
fs.cpSync(path.join(root, "node_modules/@paperboatlab/ui/src/marks/articula"), path.join(dist, "marks/articula"), {
  recursive: true,
});
fs.writeFileSync(
  path.join(dist, "index.html"),
  `<!doctype html>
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
`,
);
// this release's docs, when the commit is its tag, else next (the kit's docsVersion): what dist/docs says it is, and where
// a message's Learn more leads on the site (src/shell/docs.ts)
const docs = docsVersion(root);
// the version About shows (src/version.ts): package.json's, the one place it is written
const { version } = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8")) as { version: string };
// what `paperboat share` loads (share/gateway.ts): one file, so a release carries no node_modules
await esbuild.build({
  entryPoints: [path.join(root, "share/gateway.ts")],
  outfile: path.join(root, "share/gateway.mjs"),
  bundle: true,
  platform: "node",
  format: "esm",
  target: "node22",
  // ws is CommonJS: it asks for Node's own modules with require
  banner: { js: 'import { createRequire } from "node:module"; const require = createRequire(import.meta.url);' },
  logLevel: "warning",
});
// what reads a mesh's file, beside the page (the kit's meshFiles starts it)
await meshWorker({ esbuild, outfile: path.join(dist, "mesh-worker.js") });
const options: esbuild.BuildOptions = {
  entryPoints: [path.join(root, "src/main.tsx")],
  bundle: true,
  format: "esm",
  outdir: dist,
  jsx: "automatic",
  target: "es2022",
  minify: !process.argv.includes("--watch"),
  sourcemap: true,
  loader: { ".woff2": "file", ".woff": "file", ".ttf": "file" },
  assetNames: "fonts/[name]-[hash]",
  logLevel: "warning",
  define: {
    __DOCS__: JSON.stringify(docs),
    __GUIDE__: JSON.stringify(guidePages(path.join(root, "docs"))), // src/shell/docs.ts
    __VERSION__: JSON.stringify(version),
  },
};
if (process.argv.includes("--watch")) {
  await (await esbuild.context(options)).watch();
  console.log("watching src/ → dist/");
} else {
  await esbuild.build(options);
  // the guide as a site beside the page: a page that is wrong stops the build
  await docsSite(path.join(root, "docs"), path.join(dist, "docs"), docs);
}
