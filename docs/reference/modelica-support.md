# Modelica support

OpenModelica reads, checks and runs your models, so everything that its compiler accepts works in Articula. This page says what each view shows of a class, what you can change there, and what you write in the **Text** view.

## Classes

| Class | Views |
| --- | --- |
| `model`, `block` | **Diagram**, **Icon** and **Text**, and **3D** when it has parts from `MultiBody` |
| `connector`, `expandable connector` | **Icon** and **Text** |
| `type`, `record`, `function`, `package` | **Text** |

A package is a folder with a file for each class, or one file with all its classes in it. Files lists the classes of both. A package in one file opens as text, whichever of its classes you click. A class that you want to draw needs a file of its own.

## The diagram

| In the text | On the diagram |
| --- | --- |
| A part: `Tank left;` | A tile with the icon and the connectors of its class |
| An array of parts: `Tank t[3];` | A stack with its size |
| A part with a condition: `Tank spare if large;` | A dashed tile with the condition. It is pale while the condition is false |
| A part below `protected` | Not drawn. The menu **⋮** of the notch counts these parts |
| A part of a base class | Not drawn: see [What a class inherits](#what-a-class-inherits) |
| `inner` and `outer` | Drawn like any part. A `World` or a `System` from the Library comes with the word `inner` and with the name that the other parts look for: `world`, `system` |
| `Placement` | The place, the turn in quarters, and the mirror. All tiles have the usual size, and a size that the text gives stays in the text |

You can place, move, turn, copy and delete parts, and set their values. [[guides/write/draw-a-diagram|Draw a diagram]] shows how.

| Wires and drawings in the text | On the diagram |
| --- | --- |
| `connect(left.port, pipe.a);` | A wire, with the bends that its `Line` has. Its colour comes from [the kind of its connectors](#colours), not from the `Line` |
| `connect(source.y, sum.u[2]);` | A wire to one element of a connector that is an array |
| `connect(t[i].port, p[i].a);` in a loop | One wire between the two stacks. Write and delete it in the text |
| A wire from one element of an array to the next | Not drawn. It is inside the stack |
| Wires in an `if` | Drawn, those of every branch |
| `connect(sensor.w, bus.speed);`, a signal on a *bus*, which is an `expandable connector` | A wire. When you draw one, a card asks for the [[guides/write/draw-a-diagram#bring-signals-together-in-a-bus\|name in the bus]]. An array goes in element by element; to give a whole array one name, write the line in the text |
| `connect(left, right);` between two buses | A wire that joins all their signals |
| Texts, rectangles, ellipses, lines and polygons | Drawn under the parts. You can move, resize and delete them, and change the words of a text. The tools at the foot add texts, rectangles and lines |
| A `Bitmap`, which is a picture from a file | Not drawn |

What isn't drawn is still part of the model. It counts in the check, and it runs.

## Parameters

A double click on a part opens the dialog of its parameters. It is made from what the class says:

| In the class | In the dialog |
| --- | --- |
| A public parameter, also one of a base class | A row with its description, its unit, and the value of the class in grey |
| A parameter that is `final` or `protected` | No row |
| A `Dialog` with `tab` and `group` | The tabs, and the headings on them |
| A `Dialog` with `enable` | The row is grey while the condition is false. This works for Booleans and enumerations, also with `not`, `and`, `or`. With any other condition the row stays on |
| A `Dialog` with `showStartAttribute` | A field for the start value, and one for **fixed** |
| A `Dialog` with `colorSelector` | A field with the colour beside it |
| A Boolean, an enumeration | A box to tick, a list |

Two things have no row of their own:

- **A class that can be exchanged**, such as the medium of a part from `Modelica.Fluid`. Type it under **Modifiers**: `redeclare package Medium = Modelica.Media.Water.StandardWater`.
- **An attribute of a variable**, such as its nominal value. Type `phi(nominal = 0.1)` under **Modifiers**.

For an array of parts, a value goes to all elements, and Articula writes it with `each`. Values in braces go to them one by one: `{1, 2, 3}`. The same braces fill a parameter that is an array.

The **Variables** side of the right panel lists the parameters, inputs, outputs and variables of the model, also those that it inherits. You can add, rename and delete its own there. Which parameters are public and which `protected` you choose in the dialog [[guides/share/export-a-station#choose-what-simplicial-may-change\|Export station]].

## The icon

| In the annotation `Icon` | In Articula |
| --- | --- |
| `Line`, `Rectangle`, `Ellipse`, `Polygon`, `Text` | Drawn. You change them in the **Icon** view, where an ellipse with a start and an end is an **arc** |
| `Bitmap` | Not drawn |
| `%J` in a text | The value of the parameter `J` of each part. In the **Icon** view you type it as `{J}`. `%%` is a percent sign |
| `%name` in a text | Left out, because the name stands under every tile |
| Another word with `%`, such as `%class` | The text isn't drawn |
| `visible` | `true`, `false`, a Boolean parameter, or `not` with one. With any other condition the shape isn't drawn |
| `DynamicSelect` | The first of its two values, the one for a still picture |
| Colours | A little softer than in the text, and changed again for a dark window |
| `coordinateSystem` | The shape of the tile: square, twice as wide, or twice as high |

A connector stands at the edge that its `iconTransformation` is next to, or its `transformation` when it has no other.

## Other annotations

| Annotation | What it is used for |
| --- | --- |
| `experiment`, `__OpenModelica_simulationFlags` | The setup of a run: [[reference/simulation-settings#keep-in-the-model\|Simulation settings]] |
| `uses` | The libraries that a model needs: [[concepts/libraries#how-a-model-remembers-its-libraries\|Libraries]] |
| `Documentation` | The text that {kbd}`F1` shows for a class |
| All others, also those of other programs | They stay in the text as they are |

## What a class inherits

A class that `extends` another one has everything that the other one has. In Articula you find it here:

| From the base class | Where it shows |
| --- | --- |
| Parts and wires | In the check, in runs and in their results. The diagram has only the parts that the class declares itself; open the base class to see the others |
| Connectors | On the tile of the class, when it is part of another model |
| Parameters | In the dialog of such a part. For the class itself, set them in the text: `extends Tank(A = 0.4);` |
| The icon | Under the shapes of the class. Change these shapes in the base class |
| The stop time | It holds for the class too, until you give it its own |

## The Modelica Standard Library

Articula does more for these parts than for others:

| Part of the library | What you can do |
| --- | --- |
| `Mechanics.MultiBody` | [[guides/see-results/view-in-3d\|Watch a model in 3D]] |
| `Blocks.Interfaces` | [[guides/write/choose-the-interface\|Choose inputs and outputs]], and [[guides/run/drive-inputs\|give them a signal]] |
| `Blocks.Sources.CombiTimeTable`, `Blocks.Continuous.StateSpace` | Fill them from a file: [[guides/share/import-data\|Import parameters and data]] |

### Colours

A wire has the colour of the library that its parts come from:

| Library | Colour |
| --- | --- |
| `Blocks`, `StateGraph`, `Clocked` | Dark blue |
| `Electrical` | Blue |
| `Magnetic` | Orange |
| `Mechanics.Rotational`, `Mechanics.MultiBody` | Grey |
| `Mechanics.Translational` | Green |
| `Thermal` | Red |
| `Fluid` | Light blue |

A wire between two parts of your own classes is black, or white in a dark window. Signals have the dark blue everywhere.

## Other limits

- **A station** takes less of the language than a run. [[reference/export-station#what-a-station-cannot-take|What a station cannot take]] lists it.
- **Functions in C, and functions that write files**, are read only when you allow it: [[concepts/openmodelica#code-inside-a-model|Code inside a model]].

## See also

- **Topics:** [[guides/write/edit-as-text|Write a model as text]], [[guides/write/set-parameters|Set the parameters of a part]], [[guides/write/draw-an-icon|Draw an icon]]
- **Concepts:** [[concepts/models-and-text|Models and text]]
- **Reference:** [[reference/formats|File formats]]
