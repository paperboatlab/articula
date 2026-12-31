# Start from a library class

A library holds finished classes: the Modelica Standard Library has resistors, gears, tanks, controllers and about two thousand more. You can open each one, read its equations, and make a class of your own from it. Extend it to add something, or copy it to change what is inside.

![The card of an inertia with a menu: add, open, duplicate, extend, documentation, copy name.](../../shots/articula-use-a-library-class-card-light.webp)

*The menu of a card opens the class, copies it or extends it.*

## Read a class

1. Press {kbd}`Ctrl B` and choose the **Library** tab.
2. Type a word in the search field, for example `inertia`, or open the packages one after the other.
3. Choose **⋮** on the card of the class, then **Open (read-only)**.

The class opens in a tab of its own, as text. The physics of `Inertia` stands below `equation`:

```modelica
equation
  phi = flange_a.phi;
  phi = flange_b.phi;
  w = der(phi);
  a = der(w);
  J*a = flange_a.tau + flange_b.tau;
```

**Diagram** at the top shows the parts of a class that is built from others. **Documentation** in the card's menu opens **Help** with the name of the class: choose the class in the list to read what its authors wrote. {kbd}`F1` with a part selected on the diagram does the same.

## Open an example of the standard library

The Modelica Standard Library comes with examples that run, such as a motor with its controller. In the tree they stand in **Examples**, under the package that they belong to. **Interfaces** and **Types** stand there too. Most of what they hold opens to be read. The connectors of **Interfaces**, such as `Flange_a`, are parts: you place them like any other, and [[guides/write/choose-the-interface#add-an-input-or-an-output|your model gets that port]]. A partial one, such as `HeatPort`, opens to be read.

1. In the **Library** tab, open **Modelica**, then **Blocks**, and choose **Examples** (1).
2. Double-click the card of `PID_Controller` (2).
3. Choose **Diagram** in the line above the class.

The class opens in a tab, to read. **Duplicate…** and **Extend…** (3) make a model of your own from it. {kbd}`Ctrl R` runs your own model and not the library's: to run the example, duplicate it and run the copy. {kbd}`Ctrl K` finds these classes too, under **Classes**.

![The Library with a list of example classes, and the diagram of one of them under a line that says it is read-only.](../../shots/articula-use-a-library-class-example-light.webp)

*An example of the standard library. You read it here and change a copy of it.*

## Extend a class

Extend a class when it does what you need and you only want to add to it. This makes a flywheel that also tells how much energy it holds:

1. On the card of `Inertia` in `Modelica.Mechanics.Rotational.Components`, choose **⋮** and **Extend…**.
2. Type `Flywheel` under **Name** and choose **Extend**.
3. In the new model, choose **Text**, add the line with `E` and press {kbd}`Ctrl S`:

```modelica
model Flywheel
  "1D-rotational component with inertia, extended"
  extends Modelica.Mechanics.Rotational.Components.Inertia;
  Real E(unit = "J") = J * w^2 / 2 "Energy in the wheel";
end Flywheel;
```

`J` and `w` come from `Inertia`, and so do its two flanges, its dialog and its icon. A flywheel with `J` = 0.1 kg·m², driven for two seconds by a torque of 1 N·m, turns at 20 rad/s and holds 20 J.

Your class refers to the library's. When the library is updated, a correction there reaches your class too.

The new class is of the same kind as the library's: a record from a record, a type from a type. From a few classes Modelica takes nothing over, such as `ExternalCombiTable1D`, and these have no **Extend…**.

## Copy a class

Copy a class when you want to change what it does inside. Choose **⋮** and **Duplicate into the workspace…**, and give the copy a name. You get a file with the whole text of the class, and it is yours: change its equations, its parameters or its icon. You can copy a type, an enumeration or a signal connector in the same way.

Inside a library, a class may use short names, such as `SI.Inertia` for `Modelica.Units.SI.Inertia`, and names that its package inherits. Articula writes them in full, so that the copy also works in your folder. The copy no longer follows the library.

A class that is written `extends Name`, such as `Modelica.Media.Air.MoistAir.BaseProperties`, holds only what it changes in the class of that name that its package inherits. There is no whole text to copy, and the dialog says so.

An open library class has the same two choices, **Duplicate…** and **Extend…**, at its top.

## Troubleshooting

| Problem | Cause and fix |
| --- | --- |
| The Library doesn't show a class that you know is there | It lists the parts of a library, and of the Modelica Standard Library also the examples, interfaces and types. Type the full name of any other class as the **base class** of a new one, as in [[guides/write/make-a-class\|Make a model or another class]]. |
| *… isn't a part to place: double-click it in the Library to open it* | You dragged an example, a partial class or a type from a **Types** package onto a diagram. Open it, and duplicate or extend it. |
| The search finds nothing in a library that you have | Articula hasn't read it yet. Open its row in the tree once. |
| The whole library is missing | It isn't installed: [[guides/organise/manage-libraries\|Install Modelica libraries]]. |

## See also

- **Topics:** [[guides/write/draw-a-diagram|Draw a diagram]] with the class as it is
- **Concepts:** [[concepts/libraries|Libraries]], [[concepts/models-and-text|Models and text]]
