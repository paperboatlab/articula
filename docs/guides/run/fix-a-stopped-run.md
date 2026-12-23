# Find why a run stopped

Do this when a run fails to start or ends early.

## Steps

1. Read the card over the plot: **Simulation stopped at t = X s**, **Initialization failed** or **The simulation stopped**.
2. Choose **Plot … to X s** to see the variables it names up to that time.
3. Choose **Open line N** to go to the line it names.
4. Choose **Show the log** to read OpenModelica's words.

> [!note] Screenshot placeholder: articula-fix-a-stopped-run-card
> **Shows:** the stopped-run card.
> **State:** a run that stops part way, for example a division by a value that reaches zero.
> **Label:** 1 the heading with the time; 2 Plot to that time; 3 Open line; 4 Show the log; 5 the notch's "Stopped at".
> **Crop:** whole window 1440x900. Light and dark.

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
