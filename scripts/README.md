# scripts

**Checks.** Run `npm run check` before every commit: format, lint and types, in seconds, the same check CI runs. `npm run format` rewrites the files to the format (Biome for TypeScript, JSON and CSS, clang-format for the C++); `npm run lint:fix` applies Biome's safe fixes.

| script | what | when |
| --- | --- | --- |
| `lint-workflows.sh [<workflow>...]` | lint `.github/workflows/*.yml`: actionlint when installed, else a YAML parse | CI, on every pull request; before you push a workflow change |
| `format-cpp.sh [--check]` | clang-format (`node_modules`, pinned) over the tracked C++, `.clang-format`; `--check` only reports | `npm run format`, `npm run format:check`, `npm run check` |
| `build.ts` | the page into `dist/` (`--watch` rebuilds on change) | `npm run build`, `npm run dev` |
| `pack.sh <out dir> [<version>]` | the built page and server as `articula-<version>.tar.gz`, what `paperboat app install articula` unpacks | `release.yml`, for Linux and the Mac, and `nightly.yml` |
| `pack-check.sh <archive> <dir>` | shares a made-up hub with the archive installed (`paperboat share`) and opens Articula as a guest; `<dir>` has the other apps' release archives | `release.yml`, before the archive is uploaded: `scripts/sandbox.sh -- scripts/pack-check.sh …` |
| `test.ts` | `test/*.test.ts` with node --test, each bundled by esbuild first | `npm test` |
| `build-pbr-service.sh [<cmake args>]` | Paperboat's results service, `paperboat-pbr`, from the Paperboat source the server's build has (`server/cmake/pins.cmake`), into `server/build/pbr-service`; prints `PBR_SERVICE=` for the tests that ask it | CI's server jobs, before the server's tests; without it those tests are skipped |
| `sandbox.sh -- <command>...` | a command against a private podman store, paperboatd (`PAPERBOAT_RUNTIME_DIR`), `PAPERBOAT_HOME`, `XDG_DATA_HOME`, `XDG_STATE_HOME`, `XDG_CONFIG_HOME`, `TMPDIR` and `HOME` (new hubs' `~/Documents/paperboat`, `XDG_DOCUMENTS_DIR`): the sandbox you are in, else this checkout's own in `~/.cache/pbs/<id>`, with its `XDG_RUNTIME_DIR` in `/run/user/<uid>/pb-sandbox` (paperboat's `scripts/sandbox.sh`, kept the same) | `npm test` runs in it; a test that starts paperboatd refuses to run outside one (`sandbox.sh --check`) |
| `docs-export.ts [--check]` | `docs/export/` from the code (paperboat-ui `docs/export.md`): the help ids, keys, Ctrl K commands, settings and messages the docs' `reference` blocks and help check read, and the server's `said.hpp`; `--check` fails when a file is stale | `npm run docs:export` after changing a command, a key, a panel or a message; CI on every pull request |
| `docs-offline.ts <export>` | the docs hub's export (`malachite hub site docs <export> --check`, as a release ships it for F1) reads with no connection: no page, stylesheet or script loads from another host and every help page goes on inside the export; then, in Chrome (set `CHROME`) with every other host refused, the reader draws, moves between pages, searches, shows each theme's picture (when a page has a pair), follows a link to a heading and lands a help id on its page and heading. Prints the export's size | CI's `docs` job on every pull request |
| `sandbox-test.sh` | the guard's own test: with nothing set, `--check` refuses and `--` makes a sandbox where nothing is yours | `npm test` (`test/sandbox.test.ts`) |
