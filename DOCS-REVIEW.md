# Docs 1.0.0 review (remove before the merge)

Branch `docs/1.0.0`, checked against `origin/main` at 8710277. No app was run: facts come from the code, the tests, the old pages and release notes.

## Questions for you, most important first

1. **Shared hubs.** An installed release cannot share Articula as things stand (see Possible app bugs). The page `guides/share/work-in-a-shared-hub.md` stays, since the feature is on main; the packaging needs fixing before 1.0.0.
2. **macOS state.** The set-up page says OpenModelica has no Mac release and names the pre-release. Is that still right at 1.0.0?

## What changed

Removed: `export.md`, `getting_started.md`, `workbench.md`, `omc.md`, `settings.md`, `messages.md` (split into the pages below). Images: none were in the pages except the icon.

Old statements corrected: editor settings are in `settings.json` (not `articula.toml`); data-table import writes the data into the model; nothing installs the standard library without a yes; screenshot has no Alt S key; the hub menu no longer has Open in Malachite or a Connect to a hub dialog described here; no "From 0.x" history.

The hub starts on `getting-started` (`docs/.paperboat/reader.toml`). Its contents list is near the end of that page, above See also, since the reader builds the contents from the start page. `index.md` is the first entry.

## Page checklist

- [ ] `docs/concepts/balance.md` (new). Check: wording of the pill. Source: src/notch/notch.ts
- [ ] `docs/concepts/index.md` (new). Check: links and one-line summaries. Source: —
- [ ] `docs/concepts/libraries.md` (new). Check: wording against the app. Source: same sources as the task pages it links
- [ ] `docs/concepts/models-and-text.md` (new). Check: wording against the app. Source: same sources as the task pages it links
- [ ] `docs/concepts/openmodelica.md` (new). Check: when a folder's code runs. Source: server/src/guard*, messages code-not-run
- [ ] `docs/concepts/runs.md` (new). Check: wording against the app. Source: same sources as the task pages it links
- [ ] `docs/concepts/stations.md` (new). Check: wording against the app. Source: same sources as the task pages it links
- [ ] `docs/concepts/workspaces.md` (new). Check: wording against the app. Source: same sources as the task pages it links
- [ ] `docs/getting-started.md` (moved: getting_started.md -> getting-started.md, rewritten). Check: New model skeleton; x falls to about 0.37 at 1 s; CSV file name; Re-simulate keeps the earlier run dashed. Source: server/src/files.cpp (skeleton), src/simulate/Simulate.tsx
- [ ] `docs/guides/index.md` (new). Check: links and one-line summaries. Source: —
- [ ] `docs/guides/organise/get-a-missing-library.md` (new (split from workbench.md and omc.md)). Check: MSL offer words. Source: src/library/needs.ts, mslOffer.ts
- [ ] `docs/guides/organise/index.md` (new (split from workbench.md and omc.md)). Check: links and one-line summaries. Source: —
- [ ] `docs/guides/organise/make-a-package.md` (new (split from workbench.md and omc.md)). Check: 0.1.0, CC-BY-4.0, 64 characters. Source: src/library/make.ts and the kit dialog
- [ ] `docs/guides/organise/manage-files.md` (new (split from workbench.md and omc.md)). Check: undo of 50 steps; Git marks. Source: src/shell/FilesRail.tsx, trash.ts, git.ts
- [ ] `docs/guides/organise/manage-libraries.md` (new (split from workbench.md and omc.md)). Check: Upgrade all, Reload. Source: src/library/Packages.tsx, server/src/packages.cpp
- [ ] `docs/guides/organise/open-and-save.md` (new (split from workbench.md and omc.md)). Check: browser behaviour; Open recent. Source: src/shell/OpenDialogs.tsx
- [ ] `docs/guides/organise/open-examples.md` (new (split from workbench.md and omc.md)). Check: banner copy key; export folder of an example. Source: src/shell/place.tsx, server/src/workspace.cpp
- [ ] `docs/guides/organise/recover-from-trash.md` (new (split from workbench.md and omc.md)). Check: 30 days; "(restored)". Source: server/src/trash.cpp
- [ ] `docs/guides/run/change-parameters.md` (new (split from workbench.md)). Check: what forces a rebuild. Source: src/simulate/Simulate.tsx
- [ ] `docs/guides/run/check-a-model.md` (new (split from workbench.md)). Check: Check all summary; Fix: Ground / Fixed. Source: src/check/checkAll.ts, src/notch/notch.ts
- [ ] `docs/guides/run/drive-inputs.md` (new (split from workbench.md)). Check: signal kinds and fields. Source: src/simulate/Simulate.tsx
- [ ] `docs/guides/run/fix-a-stopped-run.md` (new (split from workbench.md)). Check: card headings and keys. Source: src/simulate/
- [ ] `docs/guides/run/index.md` (new (split from workbench.md)). Check: links and one-line summaries. Source: —
- [ ] `docs/guides/run/set-up-a-simulation.md` (new (split from workbench.md)). Check: tabs, Keep in the model default on. Source: src/simulate/SolverSettings.tsx
- [ ] `docs/guides/run/set-up-openmodelica.md` (new (split from workbench.md)). Check: Mac wording; Colima/podman tested, Docker Desktop not. Source: paperboat runtime.toml, install docs, articula#580
- [ ] `docs/guides/run/simulate.md` (new (split from workbench.md)). Check: status words; 5 minute limit. Source: src/simulate/Simulate.tsx, server/src/omc.cpp
- [ ] `docs/guides/see-results/index.md` (new (split from workbench.md and omc.md)). Check: links and one-line summaries. Source: —
- [ ] `docs/guides/see-results/plot-results.md` (new (split from workbench.md and omc.md)). Check: last six runs; x–y; one plot list per model. Source: src/simulate/Simulate.tsx, plots.ts
- [ ] `docs/guides/see-results/read-the-flat-model.md` (new (split from workbench.md and omc.md)). Check: View > Causal ODE (C++) is offered for your models. Source: src/shell/commands.ts
- [ ] `docs/guides/see-results/take-a-screenshot.md` (new (split from workbench.md and omc.md)). Check: no key; Save greyed in examples. Source: src/shell/commands.ts
- [ ] `docs/guides/see-results/view-in-3d.md` (new (split from workbench.md and omc.md)). Check: F frames, Home returns; empty text. Source: src/viewport3d/Viewport3D.tsx
- [ ] `docs/guides/share/export-a-linear-model.md` (new (split from export.md)). Check: output name, 10 min. Source: server/src/export.cpp
- [ ] `docs/guides/share/export-a-station.md` (new (split from export.md)). Check: default path; `--from-pst`. Source: server/src/export.cpp, generate.cpp
- [ ] `docs/guides/share/export-an-fmu.md` (new (split from export.md)). Check: defaults 2.0, co-simulation, CVODE. Source: server/src/export.cpp
- [ ] `docs/guides/share/export-equations.md` (new (split from export.md)). Check: stages. Source: server/src/export.cpp
- [ ] `docs/guides/share/export-results.md` (new (split from export.md)). Check: `runs/<date>_<model>/run.csv`, UTC. Source: src/transfer/Transfer.tsx
- [ ] `docs/guides/share/import-data.md` (new (split from export.md)). Check: data goes INTO the model (the old page said loadResource); u = −K x. Source: src/transfer/Transfer.tsx
- [ ] `docs/guides/share/index.md` (new (split from export.md)). Check: links and one-line summaries. Source: —
- [ ] `docs/guides/share/work-in-a-shared-hub.md` (new (split from export.md)). Check: **see question 1 first**: who may do what. Source: server/src/shared*, paperboat apps/share
- [ ] `docs/guides/write/choose-the-interface.md` (new (split from workbench.md and omc.md)). Check: tab names variables/paperboat; "Save pins". Source: src/variables/index.tsx, PaperboatBlock.tsx
- [ ] `docs/guides/write/draw-a-diagram.md` (new (split from workbench.md and omc.md)). Check: R, Shift R, F, Alt F, Ctrl D, Delete; wire onto an array port. Source: kit canvasHotkeys.ts, src/canvas/Canvas.tsx
- [ ] `docs/guides/write/draw-an-icon.md` (new (split from workbench.md and omc.md)). Check: tool list; layer reorder with Alt+arrow. Source: src/icon/
- [ ] `docs/guides/write/edit-as-text.md` (new (split from workbench.md and omc.md)). Check: changed-on-disk choices; "Add ;". Source: src/text/TextStage.tsx
- [ ] `docs/guides/write/index.md` (new (split from workbench.md and omc.md)). Check: links and one-line summaries. Source: —
- [ ] `docs/guides/write/make-a-class.md` (new (split from workbench.md and omc.md)). Check: the five kinds; "workspace root"; new model without folder. Source: src/shell/newClass.ts, NewClassSheet.tsx
- [ ] `docs/guides/write/set-parameters.md` (new (split from workbench.md and omc.md)). Check: SI prefixes; `=` binding, public/private. Source: src/component/index.tsx, popover.ts, ComponentDialog.tsx
- [ ] `docs/guides/write/use-a-library-class.md` (new (split from workbench.md and omc.md)). Check: card menu words. Source: src/library/Library.tsx
- [ ] `docs/index.md` (rewritten). Check: categories and one line each. Source: —
- [ ] `docs/reference/commands.md` (new). Check: CLI options and defaults; `bin/articula` path. Source: server/src/main.cpp
- [ ] `docs/reference/export-equations.md` (new (split from export.md)). Check: wording against the app. Source: same sources as the task pages it links
- [ ] `docs/reference/export-fmu.md` (new (split from export.md)). Check: wording against the app. Source: same sources as the task pages it links
- [ ] `docs/reference/export-linear-model.md` (new (split from export.md)). Check: Julia file is a function. Source: server/src/export.cpp
- [ ] `docs/reference/export-station.md` (new (split from export.md)). Check: the refusal list. Source: server/src/generate.cpp, server/tests/station_test.cpp
- [ ] `docs/reference/formats.md` (new). Check: import file rules. Source: src/transfer/Transfer.tsx
- [ ] `docs/reference/index.md` (new). Check: links and one-line summaries. Source: —
- [ ] `docs/reference/interface.md` (new (holds the interface help ids of the old pages)). Check: the 40 sections; each help id lands on its own. Source: src/shell/docs.ts INTERFACE
- [ ] `docs/reference/messages.md` (moved: messages.md -> reference/messages.md). Check: generated from the catalogue. Source: src/messages.ts
- [ ] `docs/reference/modelica-support.md` (new). Check: omc 1.27.1; table blocks; domains. Source: paperboat runtime.toml, generate.cpp, src/canvas/domain.ts
- [ ] `docs/reference/results.md` (new). Check: wording against the app. Source: same sources as the task pages it links
- [ ] `docs/reference/settings.md` (rewritten from settings.md). Check: the settings table is generated and lists no Articula-only setting. Source: docs/export/settings.json
- [ ] `docs/reference/shortcuts.md` (new). Check: diagram keys table (the rest is generated). Source: kit canvasHotkeys.ts
- [ ] `docs/reference/simulation-settings.md` (new). Check: solver list, defaults, ranges. Source: src/simulate/solver.ts, server/src/simulate.cpp
- [ ] `docs/release-notes.md` (new). Check: wording against the app. Source: same sources as the task pages it links
- [ ] `docs/technical/architecture.md` (new). Check: wording against the app. Source: same sources as the task pages it links
- [ ] `docs/technical/files.md` (moved from workbench.md (read and write limits)). Check: wording against the app. Source: same sources as the task pages it links
- [ ] `docs/technical/index.md` (new). Check: links and one-line summaries. Source: —
- [ ] `docs/technical/station-generator.md` (moved from export.md (internals), version history removed). Check: numbers (Newton limits, event rounds), taken from the old page and not re-derived. Source: server/src/generate.cpp
- [ ] `docs/troubleshooting.md` (new). Check: wording against the app. Source: same sources as the task pages it links
- [ ] `docs/tutorials/bouncing-ball.md` (new). Check: first bounce at about 0.45 s; Re-simulate with e=0.5. Source: Run it once: not run
- [ ] `docs/tutorials/index.md` (new). Check: links and one-line summaries. Source: —
- [ ] `docs/tutorials/rc-circuit.md` (new). Check: class paths of the MSL parts; `/` quick add; 3.2 V at 1 s (R=1k, C=1m, V=5). Source: Run it once: the numbers are from circuit theory, not from a run
- [ ] `docs/tutorials/station-for-simplicial.md` (new). Check: the model builds as a station; default path `stations/lag.pst`; notch menu words. Source: src/transfer/Transfer.tsx, src/notch/; not run
- [ ] `docs/with-other-apps.md` (new). Check: Julix runs stations via JulixBase.jl; preview setting. Source: old export.md, src/shell/settings.ts

## Not confirmed, or left out

- Nothing was run: no tutorial, no screenshot, no export. Run the three tutorials once.
- Left out because not confirmed: the `.pbr` results (not in the code), the Start page's exact button words, deep-package limits in Files, preview-tab rules beyond the basics, the Help window's two guide names, routing of wires.
- Not stated: which connector types the importer colours as which domain beyond the list.

## Screenshot placeholders

- `articula-getting-started-start-page` — `docs/getting-started.md`: the Articula window on its Start page, with no folder open.
- `articula-getting-started-text` — `docs/getting-started.md`: the window with `NewModel` open in the Text view.
- `articula-getting-started-result` — `docs/getting-started.md`: Source and Simulate with the plot and the variables list.
- `articula-get-a-missing-library-notice` — `docs/guides/organise/get-a-missing-library.md`: the notice above a model.
- `articula-make-a-package-dialog` — `docs/guides/organise/make-a-package.md`: the Make a package dialog.
- `articula-manage-libraries-dialog` — `docs/guides/organise/manage-libraries.md`: the Modelica libraries dialog.
- `articula-open-and-save-files` — `docs/guides/organise/open-and-save.md`: Files with a folder open and two tabs above the model.
- `articula-open-examples-banner` — `docs/guides/organise/open-examples.md`: an example open, with its banner at the top of the model.
- `articula-check-a-model-messages` — `docs/guides/run/check-a-model.md`: the Console on its Messages tab.
- `articula-drive-inputs-stimuli` — `docs/guides/run/drive-inputs.md`: the input rows above the plot.
- `articula-fix-a-stopped-run-card` — `docs/guides/run/fix-a-stopped-run.md`: the stopped-run card.
- `articula-set-up-a-simulation-dialog` — `docs/guides/run/set-up-a-simulation.md`: the Simulation setup dialog on General.
- `articula-set-up-openmodelica-runtime-key` — `docs/guides/run/set-up-openmodelica.md`: the top bar with the OpenModelica key.
- `articula-simulate-done` — `docs/guides/run/simulate.md`: the window after a run.
- `articula-plot-results-xy` — `docs/guides/see-results/plot-results.md`: the Simulate panel with two plot tabs, the second an x–y plot.
- `articula-view-in-3d-pendulum` — `docs/guides/see-results/view-in-3d.md`: the 3D view.
- `articula-export-a-station-dialog` — `docs/guides/share/export-a-station.md`: the export dialog on Station.
- `articula-choose-the-interface-sheet` — `docs/guides/write/choose-the-interface.md`: the Variables sheet on its **paperboat** tab.
- `articula-draw-a-diagram-canvas` — `docs/guides/write/draw-a-diagram.md`: the Diagram view with the Library open beside it.
- `articula-draw-an-icon-view` — `docs/guides/write/draw-an-icon.md`: the Icon view with its right panel.
- `articula-make-a-class-new-class` — `docs/guides/write/make-a-class.md`: the New class sheet.
- `articula-set-parameters-popover` — `docs/guides/write/set-parameters.md`: a part's popover on the diagram.
- `articula-interface-window` — `docs/reference/interface.md`: the whole window with a model open and both side parts open.
- `articula-bouncing-ball-plot` — `docs/tutorials/bouncing-ball.md`: the plot of `h` for two runs.
- `articula-rc-circuit-diagram` — `docs/tutorials/rc-circuit.md`: the Diagram view of `RC` with source, resistor, capacitor and ground, all wired in a loop.
- `articula-rc-circuit-plot` — `docs/tutorials/rc-circuit.md`: the plot of the capacitor voltage and the variables list with `v` ticked.
- `articula-station-for-simplicial-menu` — `docs/tutorials/station-for-simplicial.md`: the notch with its ⋯ menu open.

27 placeholders.

## Links to other products

Checked with all five guides' `docs/1.0.0` exported together and `--guides` given: every `pb:` link written in a page, with its heading, resolves. The shared line that a `reference` block draws still links old Paperboat pages (below).

## Possible app bugs

- Results export (`runCsv`, `src/transfer/Transfer.tsx`) joins series names without CSV quoting, so `x[1,1]` breaks columns. The plot's CSV quotes them.
- **Confirmed: a release does not ship `share/`, so an installed Articula cannot be shared.** `.github/workflows/release.yml:49` (Linux) and `:80` (macOS) copy only `dist`, `examples`, `LICENSE` and `README.md` (with `bin/` and the icon) into the archive. `scripts/build.ts:38` builds `share/gateway.mjs`, and paperboat looks for it at `<apps>/articula/share/gateway.mjs` (paperboat `apps/share/src/articula.ts:8`). Without it, `paperboat share` leaves Articula out and prints nothing about it (`apps/share/src/main.ts:110`). Both published v0.9.3 archives (`articula-0.9.3.tar.gz` and `-darwin-arm64`) were listed: no `share/` entry. v0.9.3 is older than the share code, so the archives alone would not prove it; the two `cp` lines on main at 8710277 do. No release was installed or run.
- `articula` is not put on PATH by the install, while the export dialog shows `articula export …` under In a terminal (see articula#343).
- `scripts/docs-offline.ts` (line 169) and the CI docs job still name the old pages (`getting_started.html`, `workbench.html#simulating`, `export.html#events`). They will fail on this branch; no code was changed.

## Features not on main that look meant for 1.0.0

Not documented: PR #497 (0.9.4, merged into `patch-0.9.4`, not `main`), #498 (ask before evaluating code that can run a program), #499 (a shared hub loads changed files again), #500 (CI), #486 (Modelica examples move into the Articula repo; this would change the example names), #469 (app.toml and index entry); issues #341 (`.pbr` results and ResultsPlot), #338 (F1 opens the docs panel), #343 (CLI through paperboat), #340, #457, #454, #448, #172, #171, #170, #169, #173, #45 (headless simulate), #40 (FMU import).

## Known bugs that touch what the pages say

articula#465, #460, #447, #437, #433, #421, #420 (a diagram save over an externally changed class: check the newer splice code), #415, #411.

## Help ids

Before: 251 resolve (201 to Articula pages, 50 `kit.msg.*` to the Paperboat guide). After: the same 251, and all 201 Articula ones land on their own section (193 before).

## Cross-check of the five guides

Changed:

- 23 `pb:` addresses were written bare, so they showed as text and were not links. Each is now a link; where one pointed at Get started for a task, it points at that task's Paperboat page.
- Category pages: each description is now the contents list's own label, so titles no longer show twice (the Malachite guide's form).
- Screenshot placeholders: four tutorial names now follow `articula-<page>-<what>`.
- `guides/share/work-in-a-shared-hub`: guests forward the share's port over SSH.
- Question 3 (Cancel on a Mac) is settled: Paperboat's guide no longer says Cancel fails there (`runtime.cancel`).

**App bug (Malachite's reader, `shared/reader/reference.ts`), affects the four app guides:** the line a `reference` block writes about shared entries links `user/shortcuts`, `user/commands`, `user/settings` and `user/messages-launcher` in the Paperboat guide. At 1.0.0 those pages are `reference/...`, so 16 links (four in each app guide) lead nowhere on the site. The export's `--check` does not report them. No docs change can fix it without stand-in pages at the old addresses.

To check by hand:

- [ ] `with-other-apps`: follow each link on the built site.
