# Set the parameters of a part

Do this to give a part its values, or to pass a value up to the model.

## Steps

1. On the diagram, click the part.
2. In the popover beside it, type a value in a parameter's field.
3. Click elsewhere to close the popover.
4. Press {kbd}`Ctrl S`.

A field takes a number, also with an SI prefix such as `1k` or `4.7m`.

> [!note] Picture: articula-set-parameters-dialog
> **Shows:** the dialog of an inductor, with a start value.
> **State:** the example *04 DC motor* copied to a folder `motor`, `DCMotor` open; `inductor` double-clicked.
> **Crop:** the dialog.
> **Alt:** The dialog of an inductor with its inductance and the start value of its current.
> **Caption:** A double click opens every parameter of a part, with its start values.

## What you see

The part's declaration in the Text view has the value as a modifier.

> [!note] Picture: articula-set-parameters-popover
> **Shows:** the popover of a selected resistor.
> **State:** the example *04 DC motor* copied to a folder `motor`, `DCMotor` open in the **Diagram** view; `resistor` clicked once.
> **Crop:** the part and its popover.
> **Alt:** A resistor on a diagram with its values in a popover.
> **Caption:** One click on a part shows its values. The resistance follows the model's parameter `R`.

## Variations

- **All parameters, by tab and group:** double-click the part. The dialog follows the class's `Dialog` annotations. Its **Modifiers** field takes any Modelica modification. Choose **OK**.
- **Use a model parameter:** choose **=** next to the field, then pick a variable or type a new name and choose **New**. **public** makes the new variable a Station property; **private** keeps it inside the model.
- **Array of parts:** set the value for each element, or one per element.
- **Expose a port:** in the popover's **Ports**, add a causal port as a model input or output.

## If it doesn't work

- "Not a number": write `1000`, `1k` or `4.7m`, or use the dialog's **Modifiers** field for an expression.

## See also

- [[guides/write/choose-the-interface|Choose inputs, outputs and Paperboat parameters]]
- [[guides/run/change-parameters|Run again with other values]]
