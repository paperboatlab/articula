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

A message says when it is there; a small library takes some seconds. It then stands under **Installed** and in the **Library** tab at the left, without a restart.

At its next start, Articula lists only the Modelica Standard Library in the **Library** tab. The others are still installed. One of them comes back into the tab when you open a model that uses it, or when you choose {menu}`Model > Load a library…`, type its name and press **Load**.

## Get what a model needs

A model names the libraries it was written with. When you open one that uses a library you don't have, a line above it says which one, and in which version. The model still opens, with empty tiles for the missing parts; it can be checked once the library is there.

> [!note] Picture: articula-manage-libraries-notice
> **Shows:** the line above a model that uses a library you don't have.
> **State:** `VehicleInterfaces` not installed; a model `Truck` with one part of the class `VehicleInterfaces.Drivers.NoDriver`, called `driver`, and `annotation(uses(VehicleInterfaces(version = "2.0.2")))`; just opened in the **Diagram** view.
> **Crop:** the line and the top of the model.
> **Place:** Also in `reference/interface.md`, section *The model's libraries*, after its first paragraph.
> **Alt:** A line above a model names a library that is missing, with its version.
> **Caption:** The model opens. The line above it names the library that is missing.

1. Install the library as above, in the version that the line names. The line goes.
2. Press **Check** at the top right.
3. If tiles are still empty, close the window and open the folder again. Then the parts have their icons.

The line can install a library itself when a Paperboat package brings it. It then has a key such as **Install modelica-standard-library**, or **Update** when your version is too old. For all others it says *isn't in any index you have*, meaning Paperboat's packages, and offers **Find in Packages…**, which opens the Launcher to look for one.

The line also stands above a model that was written for another main version of a library, such as 3.2.3 when you have 4.1.0. Check the model: the errors name the classes that are no longer there.

## Change or load libraries

| To | Do this |
| --- | --- |
| Get the newest version of each | **Upgrade all** in the dialog |
| Read the installed libraries again | **Reload** in the dialog |
| See an installed library in the **Library** tab | {menu}`Model > Load a library…`, type its name, then **Load** |
| Load a library that lies in the open folder | The same, with the full path of its `package.mo`, such as `/home/mei/lab/Pumps/package.mo` |
| Install from a terminal | `paperboat package add omc VehicleInterfaces` |
| Remove a library | `paperboat package remove omc VehicleInterfaces` in a terminal. It stays loaded until Articula restarts |

## Troubleshooting

| Problem | Cause and fix |
| --- | --- |
| *the package index could not be read* | The computer is offline, or the server can't be reached. Check the network and open the dialog again. |
| *… came with the package …: it changes with that package* | A Paperboat package brought the library. [Update or remove the package](pb:paperboat/guides/packages/update-remove). |
| **Install** ends with an error | The message has the reason, and **Details** shows all that the installer said. A library that was to be replaced is kept. |
| *Couldn't load …*, *file does not exist* | The name is misspelt, or the library isn't installed. A path must be complete and lead into the open folder; OpenModelica sees no other folders. |

## See also

- **Topics:** [[guides/write/use-a-library-class|Start from a library class]], [[guides/organise/make-a-package|Make a package]]
- **Concepts:** [[concepts/libraries|Libraries]]
- **Reference:** [[reference/interface#modelica-libraries|Modelica libraries]] in the interface
