# Libraries

A library is a collection of classes that other models use. A resistor, a gear and a PID controller don't have to be written again: they are in the Modelica Standard Library, together with more than two thousand other parts.

## How a model names a part

Classes are kept in **packages**, and packages can hold packages, like folders on a disk. The full name of a class is the way to it, with dots:

```modelica
  Modelica.Electrical.Analog.Basic.Resistor R1(R = 1000);
```

The first word is the library, here `Modelica`, the short name of the standard library. These are its parts for the most common tasks:

| Package | What it has |
| --- | --- |
| `Modelica.Blocks` | Signals: sources, sums, filters, controllers, tables |
| `Modelica.Electrical` | Analog and digital circuits, machines, power electronics |
| `Modelica.Mechanics.Rotational` | Shafts, gears, clutches, friction |
| `Modelica.Mechanics.Translational` | Masses, springs and dampers on a line |
| `Modelica.Mechanics.MultiBody` | Bodies and joints in space, shown in 3D |
| `Modelica.Thermal` | Heat flow, simple cooling circuits |
| `Modelica.Fluid`, `Modelica.Media` | Pipes, tanks and valves, and the fluids in them |
| `Modelica.Units.SI` | Types with a unit, such as `Voltage` |

The **Library** tab beside Files shows the same tree, with the icon of each part, and in the standard library also its examples, interfaces and types. It has a row for every library that is installed. Articula reads the Modelica Standard Library when it starts, and another one when you open its row or a model that uses it.

## How a model remembers its libraries

The parts of a library change from version to version. So a model notes which one it was written with, at the end of its text:

```modelica
  annotation(uses(Modelica(version = "4.1.0")));
```

When you open the model on another computer, Articula compares the note with the libraries that are there. If one is missing or too old, a line above the model says so and offers to install it. The model opens all the same.

## Where libraries are

Libraries are yours, not the folder's. You install one once, and every folder and hub can use it, also from the other Paperboat apps. A library is read-only. To change one of its parts, make a copy in your folder: [[guides/write/use-a-library-class|Start from a library class]].

A Paperboat package can bring a Modelica library along. It is then installed, updated and removed together with that package.

## Your own packages

A package in your folder works like a library too: its classes find each other by their names. In the tutorial [[tutorials/two-tanks|Make two tanks and a pipe]], the model `TwoTanks` uses `Tanks.Tank` and `Tanks.Pipe`. When you want them in every folder, [[guides/organise/make-a-package|make a package]] and install it.

## See also

- **Topics:** [[guides/organise/manage-libraries|Install Modelica libraries]], [[guides/write/draw-a-diagram|Draw a diagram]]
- **Concepts:** [[concepts/models-and-text|Models and text]]
- **Paperboat:** [Packages](pb:paperboat/concepts/packages)
