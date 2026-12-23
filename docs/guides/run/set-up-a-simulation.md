# Set up a simulation

Do this to choose the solver, the tolerance, the output or a flag of the run.

> [!note] Picture: articula-set-up-a-simulation-dialog
> **Shows:** the Simulation setup dialog on its first tab.
> **State:** the example *02 Mass-spring-damper* copied to a folder `spring`, `MassSpringDamper` open; {menu}`Model > Simulation setup…`; tab **General**; **Keep in the model** on.
> **Crop:** the dialog.
> **Alt:** The Simulation setup dialog with start and stop time, solver and tolerance.
> **Caption:** The first tab: times, solver and tolerance.

## Steps

1. Choose the solver chip in the notch, or {menu}`Model > Simulation setup…`.
2. On **General**, choose the method, the tolerance, the number of output intervals and the start time.
3. On **Output**, choose the result format and what it holds.
4. On **Simulation flags**, add flags or log output if you need them.
5. Leave **Keep in the model** on to write the setup into the model.
6. Choose **Done**, or **Simulate** to run at once.


## What you see

The chip shows the method and tolerance, for example "DASSL · 1e-6".

## Variations

- **Back to the defaults:** choose **Defaults**.
- With **Keep in the model** off, or for an example, the setup is kept in the browser for that model only.

## If it doesn't work

- A flag is refused: the setup sets it itself, or it is not a simulation flag.

## See also

- [[reference/simulation-settings|Simulation settings]]
- [[concepts/runs|Runs]]
