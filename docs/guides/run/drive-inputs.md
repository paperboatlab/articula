# Give an input a signal

Do this to run a model that has top-level inputs.

## Steps

1. Open the model. Each top-level input has a row of its own above the plot.
2. Choose the signal: **constant**, **step**, **ramp** or **sine**.
3. Give its values: the value; the height and start time; the slope and start time; or the amplitude and frequency in Hz.
4. Press {kbd}`Ctrl R`.

## What you see

The plot shows the input and the outputs.

> [!note] Screenshot placeholder: articula-drive-inputs-stimuli
> **Shows:** the input rows above the plot.
> **State:** a model with one Real input set to step, height 1 at 1 s, and simulated.
> **Label:** 1 the signal; 2 its values; 3 the input on the plot.
> **Crop:** the Simulate panel. Light and dark.

## Variations

- The default is a constant of 0.
- A Boolean input is constant true or false, or true from a time on.
- The signals are kept on this computer only and are not written into the model.

## If it doesn't work

- "cannot build the input harness": the message gives OpenModelica's reason.

## See also

- [[guides/write/choose-the-interface|Choose inputs, outputs and Paperboat parameters]]
