# Draw a diagram

Do this to build a model from parts, without typing equations.

## Steps

1. Open the model and choose the **Diagram** view.
2. Press {kbd}`Ctrl B` and choose the **Library** tab.
3. Search for a part and drag it onto the diagram.
4. Add the other parts the same way.
5. Drag from a connector of one part to a connector of another to wire them.
6. Press {kbd}`Ctrl S`.
7. Press {kbd}`Ctrl Shift C`.

> [!note] Picture: articula-draw-a-diagram-quick-add
> **Shows:** the quick add box with a word typed.
> **State:** the example *04 DC motor* copied to a folder `motor`, `DCMotor` open in the **Diagram** view; the wire from `resistor.n` to `inductor.p` selected; {kbd}`/` pressed and `resistor` typed.
> **Crop:** the box and the wire under it.
> **Alt:** A search box over a diagram with a list of parts.
> **Caption:** With a wire selected, the part goes into the wire.

## What you see

The parts and wires are drawn, and the Text view holds the declarations and `connect` equations.

> [!note] Picture: articula-draw-a-diagram-canvas
> **Shows:** a wire selected on a diagram, with its bends.
> **State:** the example *04 DC motor* copied to a folder `motor`, `DCMotor` open in the **Diagram** view; the wire from `inductor.n` to `emf.p` selected.
> **Labels:** 1 the views, 2 a part, 3 the selected wire, 4 text, rectangle and line, 5 the map of the diagram.
> **Crop:** the diagram.
> **Alt:** A diagram with one wire selected and handles on its bends.
> **Caption:** Drag the handles of a selected wire to move its bends.

## Variations

- **Add a part by name:** press {kbd}`/` and type. With a wire selected, the part goes into that wire.
- **Double-click** a part in the Library to place it. A notification offers **Remove**.
- **Turn or flip:** {kbd}`R` turns clockwise, {kbd}`Shift R` counter-clockwise, {kbd}`F` flips left to right, {kbd}`Alt F` top to bottom.
- **Copy a part:** select it and press {kbd}`Ctrl D`.
- **Remove:** select and press {kbd}`Delete`.
- **Select several:** hold {kbd}`Ctrl` and click.
- **Array connectors:** drop a wire on one and pick the element. Choose a new element to make the array one longer.
- **Text and shapes:** use the tools at the bottom left to put text, a rectangle or a line on the diagram.

Parts in a `protected` section are not drawn. The notch's **⋯** menu says how many are not drawn as declared. Arrays are drawn as stacks, and conditional parts are dashed with their condition.

## If it doesn't work

- The Library has no parts: see [[guides/organise/manage-libraries|Manage libraries]].
- The change is refused: the notification says why. See [[reference/messages|Messages]].
- An example does not change: it is read-only.

## See also

- [[guides/write/set-parameters|Set a part's parameters]]
- [[concepts/models-and-text|Models and text]]
- [[reference/shortcuts|Shortcuts]]
