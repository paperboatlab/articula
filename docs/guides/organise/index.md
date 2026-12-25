# Organise models and libraries

Keep your models in folders, and give them the libraries they need.

Articula works in one folder at a time. Its models show in **Files**, and what you make from them (results, stations, exports) goes into the same folder. A hub is a folder that the other Paperboat apps can open too and that keeps a history; use one when a model belongs to a project with notes, scripts or flows. Inside a folder, a Modelica **package** groups classes that belong together.

A **library** is a package that somebody else made, such as the Modelica Standard Library with its two thousand ready parts. Libraries are installed once and are there in every folder.

> [!note] Picture: articula-organise-files
> **Shows:** Files with a package unfolded.
> **State:** the example *03 Tank loop* copied to a folder `tank-loop`; the packages `Basics` and `Basics.Interfaces` unfolded; `Loop` open in the **Diagram** view.
> **Crop:** Files and the diagram.
> **Place:** Also in `reference/interface.md`, section *Files*, after its first paragraph.
> **Alt:** A package with models, a record, a function and a connector in Files, and the diagram of its top model.
> **Caption:** The package `Basics` in Files. The letter tells the kind of each class.

## Topics

### Folders and files

```toctree hidden
[[guides/organise/open-and-save]]
[[guides/organise/open-examples]]
[[guides/organise/manage-files]]
```

- [[guides/organise/open-and-save|Open and save models]]: open a folder or a hub, and save what you changed
- [[guides/organise/open-examples|Open an example]]: look at a finished model, or copy it and start from there
- [[guides/organise/manage-files|Manage files]]: rename, copy, move and delete models, and get a deleted one back

### Libraries and packages

```toctree hidden
[[guides/organise/manage-libraries]]
[[guides/organise/make-a-package]]
```

- [[guides/organise/manage-libraries|Install Modelica libraries]]: get more ready parts, for every folder and hub
- [[guides/organise/make-a-package|Make a package]]: turn your own models into a library, for yourself or for others

## Examples

| Example | What it shows |
| --- | --- |
| [[tutorials/two-tanks\|Make two tanks and a pipe]] | A package made from an empty folder |
| [[tutorials/index\|03 Tank loop]] | A finished package with every kind of class |

## Related information

- [[concepts/workspaces|Folders and hubs]]: where models live
- [[concepts/libraries|Libraries]]: how a model finds the classes it uses
- [[reference/formats|File formats]]: the files Articula reads and writes
