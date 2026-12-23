# Choose inputs and outputs

Do this to say what a model takes, gives and lets Paperboat set, before you export a station.

## Steps

1. Open the model and press {kbd}`Alt V` to open the interface sheet.
2. On the **variables** tab, find the variable or parameter. Use the filter if the list is long.
3. Under **Entry points**, check the **Inputs** and **Outputs**. Remove one with its key.
4. Open the **paperboat** tab.
5. Under **Parameters passed to Paperboat**, turn on each parameter that a station should show as a property.
6. Under **Paperboat block**, choose the side and position of each pin.
7. Choose **Save pins**.

> [!note] Picture: articula-choose-the-interface-pins
> **Shows:** the block that Paperboat shows for the tank, with its pins.
> **State:** the same model; the tab **paperboat**; `A` passed through, `k` off.
> **Crop:** the sheet.
> **Alt:** The block of a tank with an input at the left and an output at the right, and a list of its parameters.
> **Caption:** The block as Simplicial draws it. Each pin has a side and a position.

## What you see

The line under the block reads **Saved pin placement**.

> [!note] Picture: articula-choose-the-interface-sheet
> **Shows:** the variables of a tank, with its input and output.
> **State:** the model `Tank` of the tutorial *Control a model in Simplicial*; {kbd}`Alt V`; the tab **variables**.
> **Crop:** the sheet.
> **Alt:** A list of the variables of a tank, with its entry points.
> **Caption:** The Variables sheet lists what the model declares. Inputs and outputs are under **Entry points**.

## Variations

- **Make an input or output from a part:** in the part's popover, add its port.
- A parameter that is not passed keeps its value inside the model.

## If it doesn't work

- "No pins yet": add an input or output first.
- A state or input cannot be passed: only parameters can.

## See also

- [[concepts/stations|Stations]]
- [[guides/share/export-a-station|Export a station]]
