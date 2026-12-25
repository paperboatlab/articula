# Start from a library class

A library holds finished classes: the Modelica Standard Library has resistors, gears, tanks, controllers and about two thousand more. You can open each one, read its equations, and make a class of your own from it. Extend it to add something, or copy it to change what is inside.

> [!note] Picture: articula-use-a-library-class-card
> **Shows:** a card of the Library with its menu open.
> **State:** the example *04 DC motor* copied to a folder `motor`, `DCMotor` open; **Library** on `Modelica.Mechanics.Rotational.Components`; the menu **⋮** of `Inertia` open.
> **Crop:** the Library.
> **Place:** Also in `reference/interface.md`, section *Library*, after its first paragraph.
> **Alt:** The card of an inertia with a menu: add, open, duplicate, extend, documentation, copy name.
> **Caption:** The menu of a card opens the class, copies it or extends it.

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

## Extend a class

Extend a class when it does what you need and you only want to add to it. This makes a flywheel that also tells how much energy it holds:

1. On the card of `Inertia` in `Modelica.Mechanics.Rotational.Components`, choose **⋮** and **Extend into a new model…**.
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

## Copy a class

Copy a class when you want to change what it does inside. Choose **⋮** and **Duplicate into the workspace…**, and give the copy a name. You get a file with the whole text of the class, and it is yours: change its equations, its parameters or its icon.

Inside a library, a class may use short names, such as `SI.Inertia` for `Modelica.Units.SI.Inertia`. Articula writes them in full, so that the copy also works in your folder. The copy no longer follows the library.

An open library class has the same two choices, **Duplicate…** and **Extend…**, at its top.

## Troubleshooting

| Problem | Cause and fix |
| --- | --- |
| The Library doesn't show a class that you know is there | The Library lists ready parts, and leaves out the interfaces, icons, types and examples of a library. Type the full name of such a class as the **base class** of a new one, as in [[guides/write/make-a-class\|Make a model or another class]]. |
| The search finds nothing in a library that you have | Articula hasn't read it yet. Open its row in the tree once. |
| The whole library is missing | It isn't installed: [[guides/organise/manage-libraries\|Install Modelica libraries]]. |

## See also

- **Topics:** [[guides/write/draw-a-diagram|Draw a diagram]] with the class as it is
- **Concepts:** [[concepts/libraries|Libraries]], [[concepts/models-and-text|Models and text]]
