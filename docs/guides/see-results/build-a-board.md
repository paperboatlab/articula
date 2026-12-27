# Build a Board of results

A Board is a page of cards, and each card shows the plot of one run, or of several. Put on it the results that you want side by side, such as one motor with three loads. The cards stay in your folder, so the Board is still there after you close Articula.

The example on this page is *04 DC motor*. Work on a [[guides/organise/open-examples#copy-it-to-change-it|copy of the example]].

## Put runs on it

First make the three runs:

1. Press {kbd}`Ctrl R`.
2. In the figure, leave `load.w`, the speed of the load, as the only curve: take the others out with the **×** of their chips, and add it with **+**.
3. In the **Simulate** panel, type `0.1` into `J_load` under **Parameters** and press **Re-simulate**. Do the same with `0.2`.

Then put each run on the Board:

4. Drag the card of *Run 1* out of the panel. As soon as the pointer leaves the panel, a Board takes the place of the model.
5. Let go over a cell of the Board. You are back at your model, and a message says *Run 1 added to Board 1*.
6. Drag the cards of *Run 2* and *Run 3* to the Board in the same way.

Press {kbd}`Alt B`, or **Board** (1) at the top right, to see the Board. The same key brings you back to the model.

> [!note] Picture: articula-build-a-board-cards
> **Shows:** a Board with three runs of the DC motor side by side, each a card of its own with the speed of the load.
> **State:** a copy of the example *04 DC motor* in folder `motor`; three runs with `J_load` at `0.05` (the model's), `0.1` and `0.2`, the plot with `load.w` alone. Then drag the card of *Run 1*, of *Run 2* and of *Run 3* onto the Board, one after the other, only one card ticked at a time. **Arrange** and put the three in one row, size **M**, from left to right; **Done**.
> **Labels:** 1 the key **Board**, 2 a card with its chips, 3 the run and the changed value under the card, 4 the pin with the time of the run, 5 **Arrange**.
> **Crop:** the top bar and the Board, without the empty rows below the cards.
> **Alt:** A Board with three cards, each with a plot of a speed that rises, more slowly from left to right.
> **Caption:** Three loads side by side. Each card keeps its run.

To move a card or change its size, press **Arrange** (5).

To put several runs into one card, tick them in the panel and drag one of them. You can also drag the figure by its head, and the card then holds the runs that the figure shows.

## What a card shows

A card has the plot that you saw in the figure when you dragged it, with a chip for each variable (2). The **×** of a chip takes a variable out of this card, and **+** adds one. You zoom in the plot and read values as [[guides/see-results/plot-results#read-values|in the figure]].

Under the plot stand the number of the run and what you changed for it (3), and a pin with the time of the run (4). A card with several runs names the model there instead.

## Keep a run or follow the newest

A card that you drop keeps its run: its plot stays as it is, however often you simulate. Press its pin, and the card shows the newest run of its model instead. It then says *Newest run*, with the model and the number of the run.

So you can keep two runs as they are and let a third card follow your next tries. Press the pin again, and the card keeps the run that it shows now.

## Set the size and the place

Press **Arrange** at the top of the Board. Now you can:

- drag a card to another cell. The other cards make room for it.
- choose its size: **S** is one cell, **M** two side by side, **L** two by two, and **XL** three by three.
- drag its lower right corner, for any size between them.

With the keyboard, press {kbd}`Tab` until the card is selected, and move it with the arrow keys. **Reset layout** puts all cards back in the order in which they came. **Done** ends arranging.

## Have more than one Board

**New board** in the **⋮** menu at the top of the Board starts another one. With two or more, each has a tab. While you drag something, hold it over a tab to go to that Board, or let go over **New board**.

The same menu renames a Board and removes it. Boards are files in your folder, under `.articula/boards/`, so whoever gets the folder gets them too. In a [[guides/share/work-in-a-shared-hub|shared hub]] they are under `.paperboat/articula/boards/`, and everyone sees the same ones.

## Take a card off

Press the **×** of the card, or {kbd}`Delete` while it is selected. The run itself stays in the **Simulate** panel. {kbd}`Ctrl Z` on the Board brings the card back.

## Troubleshooting

| Problem | Cause and fix |
| --- | --- |
| *Run 1 is on Board 1 already* | A second card of the same run with the same curves would show nothing new. Choose other curves in the figure, and drag the run again. |
| A card says *No run of DCMotor yet* | It follows the newest run, and there is none since you opened the folder. Simulate the model. |
| **+** on a card offers only the variables that it shows | Its runs are gone from the panel, because Articula has been closed since. A card keeps the curves that it was made with. Simulate again, and drag the new run to the Board. |
| You dragged the wrong thing | Press {kbd}`Esc` before you let go, or let go over the strip at the top of the Board. Nothing is added. |

## See also

- **Topics:** [[guides/see-results/compare-runs|Compare runs]], [[guides/see-results/plot-results|Plot results]]
- **Concepts:** [[concepts/runs|Runs]]
- **Reference:** [[reference/interface#board|The interface: Board]]
