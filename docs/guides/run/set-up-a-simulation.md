# Set up a simulation

Do this to choose the solver, the tolerance, the output or a flag of the run.

## Steps

1. Choose the solver chip in the notch, or {menu}`Model > Simulation setup…`.
2. On **General**, choose the method, the tolerance, the number of output intervals and the start time.
3. On **Output**, choose the result format and what it holds.
4. On **Simulation flags**, add flags or log output if you need them.
5. Leave **Keep in the model** on to write the setup into the model.
6. Choose **Done**, or **Simulate** to run at once.

> [!note] Screenshot placeholder: articula-set-up-a-simulation-dialog
> **Shows:** the Simulation setup dialog on General.
> **State:** DASSL chosen, tolerance 1e-6, Keep in the model on.
> **Label:** 1 the three tabs; 2 the method groups; 3 tolerance; 4 intervals; 5 Keep in the model; 6 Simulate, Defaults, Done.
> **Crop:** the dialog. Light and dark.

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
