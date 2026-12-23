# Choose inputs, outputs and Paperboat parameters

Do this to say what a model takes, gives and lets Paperboat set, before you export a station.

## Steps

1. Open the model and press {kbd}`Alt V` to open the interface sheet.
2. On the **variables** tab, find the variable or parameter. Use the filter if the list is long.
3. Under **Entry points**, check the **Inputs** and **Outputs**. Remove one with its key.
4. Open the **paperboat** tab.
5. Under **Parameters passed to Paperboat**, turn on each parameter that a station should show as a property.
6. Under **Paperboat block**, choose the side and position of each pin.
7. Choose **Save pins**.

> [!note] Screenshot placeholder: articula-choose-the-interface-sheet
> **Shows:** the Variables sheet on its **paperboat** tab.
> **State:** a model with one input, one output and two parameters, one of them passed.
> **Label:** 1 the tabs; 2 a passed parameter; 3 the block preview; 4 the pin side and position; 5 Save pins.
> **Crop:** the sheet. Light and dark.

## What you see

The line under the block reads **Saved pin placement**.

## Variations

- **Make an input or output from a part:** in the part's popover, add its port.
- A parameter that is not passed keeps its value inside the model.

## If it doesn't work

- "No pins yet": add an input or output first.
- A state or input cannot be passed: only parameters can.

## See also

- [[concepts/stations|Stations]]
- [[guides/share/export-a-station|Export a station]]
