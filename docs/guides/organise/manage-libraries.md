# Install Modelica libraries

A library brings ready parts: circuits, mechanics, heat, fluids, controllers. You install it once, and the models of every folder and hub can use it.

Most models use the Modelica Standard Library. Articula offers it the first time it starts without one. Other libraries come from the index of OpenModelica, which lists the free ones with all their versions.

## Install a library

1. Choose {menu}`Model > Libraries…` and then **Add libraries**.
2. Type a part of the name, for example `vehicle`, and press **Add** beside the library.
3. Choose a version and press the key with the name, here **Add VehicleInterfaces**.

> [!note] Picture: articula-manage-libraries-dialog
> **Shows:** the Modelica libraries dialog.
> **State:** the Modelica Standard Library and `VehicleInterfaces` 2.0.2 installed; {menu}`Model > Libraries…`, on **Installed**.
> **Crop:** the dialog.
> **Place:** Also in `reference/interface.md`, section *Modelica libraries*, after its first paragraph.
> **Alt:** The dialog Modelica libraries with the installed libraries and their versions.
> **Caption:** The libraries on this computer. **Add libraries** lists those of the OpenModelica index.

A message says when it is there; a small library takes some seconds. It then stands under **Installed**, and it has a row in the **Library** tab at the left. Open the row to see its parts. After a restart, Articula reads a library only when you open its row or a model that uses it. The row of a large one says *reading…* for a moment, and the search of the tab finds its parts from then on.

## Get what a model needs

A model names the libraries it was written with. When you open one that uses a library you don't have, a line above it says which one, and in which version. The model still opens, with empty tiles for the missing parts; it can be checked once the library is there.

> [!note] Picture: articula-manage-libraries-notice
> **Shows:** the line above a model that uses a library you don't have.
> **State:** `VehicleInterfaces` not installed; a model `Truck` with one part of the class `VehicleInterfaces.Drivers.NoDriver`, called `driver`, and `annotation(uses(VehicleInterfaces(version = "2.0.2")))`; just opened in the **Diagram** view.
> **Crop:** the line and the top of the model.
> **Place:** Also in `reference/interface.md`, section *The model's libraries*, after its first paragraph.
> **Alt:** A line above a model names a library that is missing, with its version.
> **Caption:** The model opens. The line above it names the library that is missing.

Press the key in the line, here **Install VehicleInterfaces 2.0.2**. Articula gets the library, from a Paperboat package or from the index of OpenModelica, and loads it. The tiles become parts with their icons, the model is checked, and the line goes. When your version is too old, the key says **Update**.

When the line says *isn't in any index you have*, neither of the two has the library. **Find in Packages…** opens the Launcher to look for it there. A library that somebody gave you as a folder can be [loaded from your own folder](#change-or-load-libraries).

The line also stands above a model that was written for another main version of a library, such as 3.2.3 when you have 4.1.0. Check the model: the errors name the classes that are no longer there.

## Change or load libraries

| To | Do this |
| --- | --- |
| Get the newest version of each | **Upgrade all** in the dialog |
| Read the installed libraries again | **Reload** in the dialog |
| Load a library that lies in the open folder | {menu}`Model > Load a library…`, then the path of its `package.mo` in the folder, such as `Pumps/package.mo`, and **Load** |
| Install from a terminal | `paperboat package add omc VehicleInterfaces` |
| Remove a library | `paperboat package remove omc VehicleInterfaces` in a terminal. It stays loaded until Articula restarts |

## Troubleshooting

| Problem | Cause and fix |
| --- | --- |
| *the package index could not be read* | The computer is offline, or the server can't be reached. Check the network and open the dialog again. |
| *… came with the package …: it changes with that package* | A Paperboat package brought the library. [Update or remove the package](pb:paperboat/guides/packages/update-remove). |
| **Install** ends with an error | The message has the reason, and **Details** shows all that the installer said. A library that was to be replaced is kept. |
| *Couldn't load …*, *file does not exist* | The name is misspelt, or the library isn't installed. A path must lead into the open folder; OpenModelica sees no other folders. |

## See also

- **Topics:** [[guides/write/use-a-library-class|Start from a library class]], [[guides/organise/make-a-package|Make a package]]
- **Concepts:** [[concepts/libraries|Libraries]]
- **Reference:** [[reference/interface#modelica-libraries|Modelica libraries]] in the interface
