# Make a model or another class

Everything you write in Modelica is a class: a model, a block, a connector, a record, a function or a package. Make a plain model when you start something small. Use the dialog **New class** when you need another kind of class, or want the class in a package together with the parts it belongs to.

> [!note] Picture: articula-make-a-class-new-class
> **Shows:** the dialog **New class**, filled in.
> **State:** the package `Tanks` of the tutorial *Make two tanks and a pipe* open; {kbd}`Ctrl Shift N`; name `Valve`, kind **model**, package `Tanks`.
> **Crop:** the dialog.
> **Place:** Also in `reference/interface.md`, section *New class*, after its first paragraph.
> **Alt:** The dialog New class with a name, five kinds, a package and a preview of the text.
> **Caption:** A model `Valve` in the package `Tanks`. The preview shows the text that Articula writes.

## Make a model

1. Open the folder or hub that should hold the file ({kbd}`Ctrl Shift O`).
2. Press {kbd}`Ctrl N`.
3. Type a name, for example `Coffee`, and choose **Create**.

Articula saves the model you had open, writes `Coffee.mo` at the top of the folder and opens it. The new model is empty:

```modelica
model Coffee
end Coffee;
```

Fill it by [[guides/write/draw-a-diagram|drawing a diagram]] or by [[guides/write/edit-as-text|writing text]].

When no folder is open, the file goes into `Documents/paperboat/articula` in your home folder, and Articula opens that folder.

## Make a block, connector, record or function

{kbd}`Ctrl Shift N`, or {menu}`Model > New class…`, opens the dialog **New class**. Give a **name**, a **kind** and a **package**, look at the text under **skeleton**, and choose **Create class**. Files lists the new class, and it opens.

| Kind | What it is for | What the new file has in it |
| --- | --- | --- |
| **model** | A part or a system with behaviour | A variable `x` and the equation `der(x) = -x` |
| **block** | A calculation with inputs and outputs | An input `u`, an output `y`, and `y = u` |
| **connector** | The opening where one part joins another | `Real v` and `flow Real i` |
| **record** | Values that belong together | `Real x` |
| **function** | A calculation that an equation calls | An input `u`, an output `y`, and `y := u` |

For the valve in the picture, Articula writes this into `Tanks/Valve.mo`:

```modelica
within Tanks;

model Valve
  "A new model."
  Real x;
equation
  der(x) = -x;
end Valve;
```

The body is a placeholder that can be checked and simulated as it is. Replace it, and the words in quotes, with your own.

## Put classes into a package

A package is a folder with a file `package.mo` in it. Its classes belong together and carry its name: the valve above is `Tanks.Valve`.

1. Choose {menu}`Model > New package…` and give a name.
2. In Files, right-click the package and choose **New class…**. The dialog opens with this package chosen.

In the dialog, **workspace root** stands for the top of the folder, outside every package.

## Build on another class

**base class (optional)** takes the full name of a class that the new one extends. The new class then has everything the other one has, and you add what is missing. Its diagram draws only the parts that you add.

This is how you write an electrical part of your own. `Modelica.Electrical.Analog.Interfaces.OnePort` has two pins, the voltage `v` between them and the current `i` through them, but no equation that relates the two. A light-emitting diode adds one:

```modelica
model Led
  "A light-emitting diode"
  extends Modelica.Electrical.Analog.Interfaces.OnePort;
  parameter Real Vf = 1.8 "Voltage at which it starts to conduct, in V";
  parameter Real Rd = 20 "Resistance when it conducts, in Ohm";
equation
  i = if v > Vf then (v - Vf) / Rd else 0;
end Led;
```

With a source of 5 V and a resistor of 220 Ω in front of it, this diode carries 13.3 mA.

A class that the Library shows has a shorter way to the same end: [[guides/write/use-a-library-class|Start from a library class]].

## Choose a name

A class name starts with a letter or `_` and holds letters, digits and `_`. It has no spaces, dots or dashes. **Create class** stays off until the name is right.

Modelica tells capital letters from small ones. By custom a class starts with a capital letter and a part made from it with a small one, so that `Tank` is the class and `tank` is one tank in a model.

## Troubleshooting

| Problem | Cause and fix |
| --- | --- |
| **New class…** is grey | No folder or hub is open. Open one with {kbd}`Ctrl Shift O`. |
| *… already exists* | The folder has a file of that name. Choose another name, or open that file. |
| *… is an example: it opens read-only* | Copy the example to a folder of your own first, as [[guides/organise/open-examples\|Open an example]] shows. |

## See also

- **Topics:** [[guides/organise/manage-files|Manage files]], [[guides/organise/make-a-package|Make a package]] to give your classes to others
- **Concepts:** [[concepts/models-and-text|Models and text]]
- **Reference:** [[reference/formats|File formats]]
