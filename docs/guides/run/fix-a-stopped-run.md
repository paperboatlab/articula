# Fix a stopped run

Do this when a run fails to start or ends early.

> [!note] Picture: articula-fix-a-stopped-run-card
> **Shows:** the card of a run that stopped early.
> **State:** the model `Tank` of this page, run to 100 s; it stops when the tank overflows.
> **Crop:** the Simulate panel.
> **Alt:** A card that says that the simulation stopped, with the message of the model and three keys.
> **Caption:** The card says when the run stopped and why. Its first key plots the variables of the condition.

## Steps

1. Read the card over the plot: **Simulation stopped at t = X s**, **Initialization failed** or **The simulation stopped**.
2. Choose **Plot … to X s** to see the variables it names up to that time.
3. Choose **Open line N** to go to the line it names.
4. Choose **Show the log** to read OpenModelica's words.


## What you see

The notch also says **Stopped at X s** or **Init failed**.

## Variations

- **More detail:** in Simulation setup, on **Simulation flags**, turn on a log, for example **Initialization** or **Nonlinear systems**, and run again.
- **Initialization:** set start values with `fixed = true`, or set the flag **Initialization** to **none**.

## If it doesn't work

- See [[troubleshooting|Troubleshooting]].

## See also

- [[reference/simulation-settings|Simulation settings]]
- [[reference/messages|Messages]]
