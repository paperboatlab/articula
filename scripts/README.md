# scripts

| script | what | when |
| --- | --- | --- |
| `lint-workflows.sh [<workflow>...]` | lint `.github/workflows/*.yml`: actionlint when installed, else a YAML parse | CI, on every pull request; before you push a workflow change |
| `build.ts` | the page into `dist/` (`--watch` rebuilds on change) | `npm run build`, `npm run dev` |
| `test.ts` | `test/*.test.ts` with node --test, each bundled by esbuild first | `npm test` |
