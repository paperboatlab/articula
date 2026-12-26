// node scripts/docs-offline.ts <export>: the docs export Articula ships (dist/docs, which F1 opens in the docs window)
// reads with no connection. The check is the kit's, the same for every app (`@paperboatlab/ui/docs-offline`): no file
// loads from another host, and the reader, in Chrome with every other host refused, goes where this says. Here are
// Articula's own pages and words.
import { docsOffline } from "@paperboatlab/ui/docs-offline";

await docsOffline(process.argv[2], {
  contents: { rows: "Tutorials and examples", page: "tutorials/index.html" },
  search: { words: "fix a stopped run", page: "guides/run/fix-a-stopped-run.html" },
  link: {
    on: "reference/simulation-settings.html",
    name: "a short pulse",
    to: "guides/run/set-up-a-simulation.html#catch-a-short-pulse",
  },
  help: { "articula.panel.simulate": "reference/interface.html#source-and-simulate" },
  messages: "articula",
});
