# Install Modelica libraries

A library brings ready parts: circuits, mechanics, heat, fluids, controllers. You install it once, and every folder and hub can use it.

Most models use the Modelica Standard Library. Articula offers it the first time it starts without one. Other libraries come from the index of OpenModelica, which lists the free ones with all their versions.

## Install a library

1. Choose {menu}`Model > Libraries…`.
2. Under **Add libraries**, find the library.
3. Choose a version and add it.

> [!note] Picture: articula-manage-libraries-dialog
> **Shows:** the Modelica libraries dialog.
> **State:** the Modelica Standard Library and one more library installed; {menu}`Model > Libraries…`, on **Installed**.
> **Crop:** the dialog.
> **Place:** Also in `reference/interface.md`, section *Modelica libraries*, after its first paragraph.
> **Alt:** The dialog Modelica libraries with the installed libraries and their versions.
> **Caption:** The libraries on this computer. **Add libraries** lists those of the OpenModelica index.

It appears under **Installed** and in the **Library** tab at the left, without a restart.

## Get what a model needs

A model names the libraries it was written with. When you open one that uses a library you don't have, a line above it says so. The model still opens; it can be checked once the library is there.

> [!note] Picture: articula-manage-libraries-notice
> **Shows:** the line above a model that uses a library you don't have.
> **State:** a model that uses a library of the OpenModelica index that isn't installed; just opened.
> **Crop:** the line and the top of the model.
> **Place:** Also in `reference/interface.md`, section *The model's libraries*, after its first paragraph.
> **Alt:** A line above a model names a library that is missing and offers to install it.
> **Caption:** The model opens. The line above it installs what it needs.

Press **Install** beside a library, or **Install all**. **Update** stands there when you have the library in another version than the model asks for. The line goes when everything is there. A library that isn't in the index has **Find in Packages…**, which looks for a Paperboat package that brings it.

## Change or load libraries

| To | Do this |
| --- | --- |
| Get the newest version of each | **Upgrade all** in the dialog |
| Load a library of your own from the folder | {menu}`Model > Load a library…`, type its name or choose its `package.mo`, then **Load** |
| Read the installed libraries again | **Reload** in the dialog |
| Install from a terminal | `paperboat package install modelica-standard-library` |

A library that you remove stays loaded until Articula restarts.

## Troubleshooting

| Problem | Cause and fix |
| --- | --- |
| *the package index could not be read* | The computer is offline, or the server can't be reached. Check the network and open the dialog again. |
| *… came with the package …: it changes with that package* | A Paperboat package brought the library. [Update or remove the package](pb:paperboat/guides/packages/update-remove). |
| **Install** ends with an error | The message has the reason, and **Details** shows all that the installer said. A library that was to be replaced is kept. |

## See also

- **Topics:** [[guides/write/use-a-library-class|Start from a library class]], [[guides/organise/make-a-package|Make a package]]
- **Concepts:** [[concepts/libraries|Libraries]]
- **Reference:** [[reference/interface#modelica-libraries|Modelica libraries]] in the interface
