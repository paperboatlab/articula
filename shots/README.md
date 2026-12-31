# Pictures of the guide

One scene for each picture of the guide. A scene's name is the picture's name; `<name>-light.webp` and `-dark.webp` are in `docs/shots/`.

`take.sh <name> …` takes scenes with Shots, from this folder, in a test copy of Paperboat. It moves the pictures to `docs/shots/` and clears the corners of dialogs (`corners.sh`). Take them with a released Articula, not with a build of main. `articula-manage-libraries-dialog` needs VehicleInterfaces 2.0.2 installed in the copy, `articula-manage-libraries-notice` needs it not installed. `articula-drive-inputs-rig` needs the package `arduino`; take the pictures that list examples or libraries without it.

The two `.mjs` files are for pictures that Shots can't take; their head says how to run them.

| Scene | Folder | Page under `docs/` |
| --- | --- | --- |
| `articula-bouncing-ball-plot.scene.toml` | `ball` | tutorials/bouncing-ball.md, tutorials/index.md |
| `articula-build-a-board-cards.scene.toml` | `motor` | guides/see-results/build-a-board.md, reference/interface.md |
| `articula-change-parameters-runs.scene.toml` | `spring` | guides/run/change-parameters.md |
| `articula-check-a-model-messages.scene.toml` | `check-messages/tank` | guides/run/check-a-model.md, reference/interface.md |
| `articula-check-a-model-notch.scene.toml` | `check/tank` | guides/run/check-a-model.md |
| `articula-choose-the-interface-pins.scene.toml` | `tank` | guides/write/choose-the-interface.md |
| `articula-choose-the-interface-sheet.scene.toml` | `tank` | guides/write/choose-the-interface.md, reference/interface.md |
| `articula-compare-runs-figure.scene.toml` | `spring` | guides/see-results/compare-runs.md |
| `articula-draw-a-diagram-arrange-after.scene.toml` | `arrange` | guides/write/draw-a-diagram.md |
| `articula-draw-a-diagram-arrange-before.scene.toml` | `arrange` | guides/write/draw-a-diagram.md |
| `articula-draw-a-diagram-branch.scene.toml` | `branch` | guides/write/draw-a-diagram.md |
| `articula-draw-a-diagram-bus.scene.toml` | `drive` | guides/write/draw-a-diagram.md |
| `articula-draw-a-diagram-canvas.scene.toml` | `circuits` | guides/write/draw-a-diagram.md, reference/interface.md |
| `articula-draw-a-diagram-quick-add.scene.toml` | `circuits` | guides/write/draw-a-diagram.md |
| `articula-draw-an-icon-view.scene.toml` | `water` | guides/write/draw-an-icon.md |
| `articula-drive-inputs-rig.scene.toml` | `motor-rig` | guides/run/drive-inputs.md |
| `articula-drive-inputs-stimuli.scene.toml` | `tank` | guides/run/drive-inputs.md |
| `articula-edit-as-text-error.scene.toml` | `models` | guides/write/edit-as-text.md |
| `articula-export-a-linear-model-dialog.scene.toml` | `linear/pendulum` | guides/share/export-a-linear-model.md |
| `articula-export-a-station-dialog.scene.toml` | `tank` | guides/share/export-a-station.md, reference/interface.md |
| `articula-fix-a-stopped-run-card.scene.toml` | `stopped/tank` | guides/run/fix-a-stopped-run.md |
| `articula-getting-started-result.scene.toml` | `models` | getting-started.md |
| `articula-getting-started-text.scene.toml` | `models` | getting-started.md |
| `articula-getting-started-window.scene.toml` | `circuits` | getting-started.md, reference/interface.md |
| `articula-import-data-parameters.scene.toml` | `motor` | guides/share/import-data.md |
| `articula-import-data-table.scene.toml` | `filling` | guides/share/import-data.md |
| `articula-interface-simulate.scene.toml` | `spring` | reference/interface.md |
| `articula-interface-top-bar.scene.toml` | `Furuta Lab` | reference/interface.md |
| `articula-make-a-class-new-class.scene.toml` | `water` | guides/write/make-a-class.md, reference/interface.md |
| `articula-make-a-package-dialog.scene.toml` | `Furuta Lab` | guides/organise/make-a-package.md, reference/interface.md |
| `articula-manage-files-trash.scene.toml` | `tank-loop` | guides/organise/manage-files.md, reference/interface.md |
| `articula-manage-libraries-dialog.scene.toml` | `motor` | guides/organise/manage-libraries.md, reference/interface.md |
| `articula-manage-libraries-notice.scene.toml` | `truck` | guides/organise/manage-libraries.md, reference/interface.md |
| `articula-models-and-text-parts.scene.toml` | `parts` | concepts/models-and-text.md |
| `articula-open-and-save-start.scene.toml` | `start-page/pendulum` | guides/organise/open-and-save.md, reference/interface.md |
| `articula-open-examples-search.scene.toml` | `motor` | guides/organise/open-examples.md, reference/interface.md |
| `articula-organise-files.scene.toml` | `tank-loop` | guides/organise/index.md, reference/interface.md |
| `articula-overview-window.scene.toml` | `pendulum` | index.md, tutorials/index.md |
| `articula-pendulum-diagram.scene.toml` | `pendulum-first` | tutorials/pendulum.md |
| `articula-pendulum-view.scene.toml` | `swing/pendulum` | index.md, tutorials/index.md, tutorials/pendulum.md |
| `articula-plot-results-chips.scene.toml` | `motor` | guides/see-results/plot-results.md |
| `articula-plot-results-xy.scene.toml` | `spring` | guides/see-results/plot-results.md |
| `articula-rc-circuit-diagram.scene.toml` | `circuits` | index.md, tutorials/index.md, tutorials/rc-circuit.md |
| `articula-rc-circuit-plot.scene.toml` | `circuits` | tutorials/rc-circuit.md |
| `articula-read-the-flat-model-view.scene.toml` | `circuits` | guides/see-results/read-the-flat-model.md |
| `articula-run-result.scene.toml` | `spring` | guides/run/index.md, tutorials/index.md |
| `articula-see-results-plot.scene.toml` | `speed` | guides/see-results/index.md, tutorials/index.md |
| `articula-set-parameters-dialog.scene.toml` | `motor` | guides/write/set-parameters.md, reference/interface.md |
| `articula-set-parameters-popover.scene.toml` | `motor` | guides/write/set-parameters.md |
| `articula-set-up-a-simulation-dialog.scene.toml` | `spring` | guides/run/set-up-a-simulation.md, reference/interface.md |
| `articula-set-up-openmodelica-runtime-key.scene.toml` | `motor` | guides/run/set-up-openmodelica.md |
| `articula-shape-from-a-file-arm.scene.toml` | `lab` | guides/see-results/shape-from-a-file.md |
| `articula-simulate-done.scene.toml` | `spring` | guides/run/simulate.md, reference/interface.md |
| `articula-station-for-simplicial-flow.mjs` | `tank` | index.md, tutorials/index.md, tutorials/station-for-simplicial.md |
| `articula-tutorials-dc-drive-station.scene.toml` | `articula-examples` | tutorials/index.md |
| `articula-tutorials-dc-motor.scene.toml` | `motor` | tutorials/index.md |
| `articula-tutorials-decay.scene.toml` | `decay` | tutorials/index.md |
| `articula-tutorials-messages.scene.toml` | `articula-examples` | tutorials/index.md |
| `articula-tutorials-tank-loop.scene.toml` | `tank-loop` | tutorials/index.md |
| `articula-two-tanks-diagram.scene.toml` | `water` | tutorials/index.md, tutorials/two-tanks.md |
| `articula-two-tanks-plot.scene.toml` | `water` | tutorials/two-tanks.md |
| `articula-use-a-library-class-card.scene.toml` | `motor` | guides/write/use-a-library-class.md, reference/interface.md |
| `articula-use-a-library-class-example.scene.toml` | `motor` | guides/write/use-a-library-class.md |
| `articula-view-in-3d-pendulum.scene.toml` | `pendulum` | guides/see-results/view-in-3d.md |
| `articula-work-in-a-shared-hub.mjs` | `Furuta Lab` | guides/share/work-in-a-shared-hub.md |
| `articula-write-diagram.scene.toml` | `circuits` | guides/write/index.md |
