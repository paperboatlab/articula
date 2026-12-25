# Set the parameters of a part

A part from a library comes with default values, and most models need others. You type them on the diagram, beside the part. A value is a number, a formula, or the name of a parameter of your model, so that one number sets several parts and can be changed before a run.

## Type a value

> [!note] Picture: articula-set-parameters-popover
> **Shows:** the popover of a selected resistor.
> **State:** the example *04 DC motor* copied to a folder `motor`, `DCMotor` open in the **Diagram** view; `resistor` clicked once.
> **Crop:** the part and its popover.
> **Alt:** A resistor on a diagram with its values in a popover.
> **Caption:** One click on a part shows its values. The resistance follows the model's parameter `R`.

1. Click the part.
2. Type the value in its field. `1000` and `1k` mean the same: a field reads the prefixes p, n, u, m, k, M, G and T.
3. Press {kbd}`Enter`, or click somewhere else.

A parameter whose name is grey has the default of the class. In the text, a value you set stands in brackets after the name of the part:

```modelica
Modelica.Electrical.Analog.Sources.StepVoltage source(V = 10, startTime = 0.1);
```

## Use a parameter of the model

The motor in the picture has its data at the top of the model, where you find and change them in one place. Each part takes its value from there:

```modelica
  parameter Modelica.Units.SI.Resistance R = 1 "Armature resistance";
  Modelica.Electrical.Analog.Basic.Resistor resistor(R = R);
```

In `resistor(R = R)` the first `R` belongs to the resistor, the second to the model.

Choose **=** beside a field to join it to a parameter. The list shows the parameters of the model: pick one, or type the name of a new one and press **New**. The new one gets the number of the field for its value. The key **public** beside its name turns into **private** with a click. A public parameter can be changed before a run and becomes a property of an exported station; a private one stays inside the model. **×** takes the link away and leaves the number.

## Set start values and everything else

> [!note] Picture: articula-set-parameters-dialog
> **Shows:** the dialog of a turning mass, with its start values.
> **State:** the example *04 DC motor* copied to a folder `motor`, `DCMotor` open; `load` double-clicked.
> **Crop:** the dialog.
> **Place:** Also in `reference/interface.md`, section *A part's parameters*, after its first paragraph.
> **Alt:** The dialog of an inertia with its moment of inertia and the start values of its angle and speed.
> **Caption:** A double click opens every parameter of a part, with its start values.

Double-click the part to open all its parameters, in the tabs and groups that its authors chose, each with its unit and a few words of explanation. **×** beside a value goes back to that of the class.

A field here takes a formula too, such as `2 * R` or `100 * sqrt(2)`. It may use the parameters of the model, the functions of Modelica, and those of a library or of your own classes by their full names. A drive that turns at 1500 revolutions per minute gets `Modelica.Units.Conversions.from_rpm(1500)`, because its speed is in rad/s.

A part that stores something has **start** values too, under **Initialization**. A run begins there when **fixed** is on: the load in the picture starts at the angle 0, at rest. With **fixed** off, the number is only a first guess, and OpenModelica may choose another start.

**Modifiers**, at the foot, takes what has no field of its own, written as in Modelica. The classes of the capacitor and the inductor, for example, offer no start values in the dialog. Type `v(start = 0, fixed = true)` here, and the capacitor begins empty. Below it stands the line that goes into the text. **OK** writes all your changes as one step that {kbd}`Ctrl Z` takes back; **Cancel** drops them.

## Set the values of an array

A parameter that is a vector takes its numbers in braces, `{1, 2, 3}`. A matrix stands in square brackets, with a semicolon between two rows: `[0, 1; -2, -3]` is the matrix `A` of a `StateSpace` block with the rows 0, 1 and −2, −3.

For an array of parts, the popover asks how to read a value: **each** gives every element the same one, **per element** has a field for each. In the dialog, write the values of all elements in braces, `{100, 220, 330}`; one value without braces counts for every element.

## Troubleshooting

| Problem | Cause and fix |
| --- | --- |
| *Not a number: write 1000, 1k or 4.7m.* | The field beside the part takes numbers. For a formula such as `2 * R`, open the dialog with a double click. |
| A value beside the part is a formula that you can't change | Double-click the part and change it in the dialog. |
| *Nothing changed: a value can't call …* | Modelica has no function of this name, or none that is loaded. Write a library's function with its full name, for example `Modelica.Math.atan3(y, x)`. |
| The notch says that a parameter *needs a value* | The class has no default for it. Click the part and type one. |

## See also

- **Topics:** [[guides/run/change-parameters|Run again with other values]], [[guides/share/import-data|Import parameters and data]]
- **Concepts:** [[concepts/models-and-text|Models and text]]
