# Compare runs

Put several runs of a model into one figure to see what a changed value did. Each run has a colour of its own, and a table at the head of the figure says which values differ.

> [!note] Picture: articula-compare-runs-figure
> **Shows:** three runs of the mass on a spring in one figure, beside their cards.
> **State:** a copy of the example *02 Mass-spring-damper*; three runs with `d` at `0.5`, `1` and `2`; the card of *Run 3* pressed and the other two ticked. `x` and `v` plotted.
> **Labels:** 1 the tick on a card, 2 the table of what differs, 3 a plot of one variable, with all three runs, 4 the pin on a card.
> **Crop:** the figure and the right panel.
> **Alt:** A figure with swinging curves in three colours, a table of the values of d, and three ticked cards.
> **Caption:** Three values of the damping in one figure.

The runs on this page are those of *02 Mass-spring-damper* with the damping `d` at 0.5, 1 and 2. Work on a [[guides/organise/open-examples#copy-it-to-change-it|copy of the example]]: the example itself can't keep a run, so its cards have no pin. [[guides/run/change-parameters|Run again with other values]] shows how to make such runs.

## Find a run

Every run is a card in the **Simulate** panel at the right. A card has a small picture of the curve, the number of the run, the values that were changed for it, and the time. The newest card stands on top, below the pinned ones. When the text or the diagram of the model changed between two runs, the line *model changed* stands between their cards. The runs of each model stand under its name, and those of the models you aren't looking at are folded away.

Press a card and its figure opens beside the diagram. Press it again and the figure closes. The parameters for the next run stay above the cards.

## Put runs into one figure

1. Press the card of one run.
2. Tick the card of another (1). The figure now says *2 runs*.
3. Tick more cards to add them.

{kbd}`Ctrl` and a click on a card does what the tick does. {kbd}`Shift` and a click takes every card from the open one to the one that you click.

The table (2) has a column for each run and a row for each parameter that differs. A click on the number of a run at the head of its column takes it out of the figure. Below the table stand the chips of the variables, and each variable has a plot of its own with a curve for every run (3). **+** and the **×** of a chip [[guides/see-results/plot-results#choose-the-curves|put variables in and take them out]] for all runs at once. The plots share the time, so they zoom together.

A run has the same colour on its card, in the table and in every plot. There are six colours. From the seventh run on they come again, with dashed lines.

## Keep one run beside the next

A new run opens a figure of its own. To try values against one run, pin that run with the pin on its card (4), and leave its figure open. A pinned run that is in the figure stays there when a new run ends, and the new one stands beside it.

A pinned run is also kept for good: it stays with the folder when Articula is closed. Press the pin again to let it go.

## When the runs don't match

A variable that a run doesn't have makes its chip grey, most often because the model changed between the runs. The chip says, for example, *v not in Run 6*. Click it, and the list asks what stands in the place of `v` in that run. When exactly one new variable of the run ends in the same name, the chip also has a key such as **use rotor.w**, which takes it at once.

A chip that says *m in Run 3* means that the run has the variable in another unit. That run stays out of the variable's plot.

## Keep the runs side by side

Drag one of the ticked cards to a [[guides/see-results/build-a-board|Board]], and a card there keeps the runs of the figure together with their curves.

## Delete runs

The × on a card deletes the run. The × beside the name of the model deletes all of its runs except the pinned ones. A message then offers **Undo**, which brings them back.

## How long runs are kept

Articula keeps the newest 20 runs of each model until you open another folder or close Articula. They are there after a reload, in a second window and, in a [[guides/share/work-in-a-shared-hub|shared hub]], for everybody. They aren't part of the model's file. Runs with very large results go sooner: together they take at most 2 GiB, and never more than half of the free disk.

A pinned run stays with the folder and doesn't count among the 20. It is two files, one ending in `.pbr` with the curves and one ending in `.toml` with the values, under `.articula/runs/` in your folder. In a hub they are under `.paperboat/articula/runs/`.

## Take the curves with you

The key **Save the plotted curves (CSV)** at the head of the figure saves the curves of all runs that are in it. [[guides/share/export-results|Export results]] shows what is in the file.

## Troubleshooting

| Problem | Cause and fix |
| --- | --- |
| The figure shows the new run alone | Only pinned runs stay when a new run ends. Tick the earlier cards again, or pin the run that you compare with. |
| A run is gone | It was older than the newest 20, or you opened another folder or closed Articula since. Pin the runs that you want to keep. |
| A card has no pin | The model is an example, or no folder is open. Copy the example, or save the model into a folder. In a shared hub, only those who may run models can pin a run. |

## See also

- **Topics:** [[guides/see-results/plot-results|Plot results]], [[guides/run/change-parameters|Run again with other values]]
- **Concepts:** [[concepts/runs|Runs]]
- **Reference:** [[reference/results|Results]]
