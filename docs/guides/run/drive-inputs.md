# Give an input a signal

Do this to run a model that has top-level inputs.

> [!note] Picture: articula-drive-inputs-stimuli
> **Shows:** an input with a step, and the level that follows.
> **State:** the model `Tank` of the tutorial *Control a model in Simplicial*; its input `q_in` set to **step**; run once; `h` ticked; the panel on **Plots**.
> **Crop:** the Simulate panel.
> **Alt:** The row of an input with a step, above a plot of a level.
> **Caption:** The inflow steps up, and the level follows.

## Steps

1. Open the model. Each top-level input has a row of its own above the plot.
2. Choose the signal: **constant**, **step**, **ramp** or **sine**.
3. Give its values: the value; the height and start time; the slope and start time; or the amplitude and frequency in Hz.
4. Press {kbd}`Ctrl R`.

## What you see

The plot shows the input and the outputs.


## Variations

- The default is a constant of 0.
- A Boolean input is constant true or false, or true from a time on.
- The signals are kept on this computer only and are not written into the model.

## If it doesn't work

- "cannot build the input harness": the message gives OpenModelica's reason.

## See also

- [[guides/write/choose-the-interface|Choose inputs, outputs and Paperboat parameters]]
