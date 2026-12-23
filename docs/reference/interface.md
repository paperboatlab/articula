---
help: ["articula.page.start#start-page", "articula.panel.files#files", "articula.panel.library#library", "articula.panel.example-banner#example-banner", "articula.panel.model-needs#the-models-libraries", "articula.panel.stage#the-model", "articula.panel.notch#the-notch", "articula.panel.simulate#source-and-simulate", "articula.panel.variables#variables-sheet", "articula.dialog.search#command-search", "articula.dialog.settings#settings", "articula.dialog.about#about-articula", "articula.dialog.help#help", "articula.dialog.console#console", "articula.dialog.new-model#new-model", "articula.dialog.new-class#new-class", "articula.dialog.new-package#new-package", "articula.dialog.duplicate#duplicate-a-class", "articula.dialog.rename#rename-a-class", "articula.dialog.extend#duplicate-or-extend-a-library-class", "articula.dialog.component#a-parts-parameters", "articula.dialog.load-library#load-a-library", "articula.dialog.libraries#modelica-libraries", "articula.dialog.simulation-setup#simulation-setup", "articula.dialog.transfer#export-and-import", "articula.dialog.replace-file#replace-a-file", "articula.dialog.trash#trash", "articula.dialog.open-local#open-a-model", "articula.dialog.open-from-hub#open-from-the-hub", "articula.dialog.save-to-hub#save-as-in-the-hub", "articula.dialog.export-to-hub#export-place-in-the-hub", "articula.dialog.typed-path#type-a-path", "articula.dialog.copy-example#copy-an-example", "articula.dialog.choose-folder#choose-a-folder", "articula.dialog.make-package#make-a-package", "articula.dialog.unsaved#save-changes", "articula.dialog.example-offer#open-an-example-of-a-missing-package", "articula.dialog.msl-offer#install-the-modelica-standard-library", "articula.dialog.app-switcher#switch-app", "articula.dialog.server-gone#articula-stopped"]
---

# Interface

Every panel and dialog of Articula. {kbd}`F1` on one of them opens its section here.

## The window

The top bar holds the menus, the folder or hub, **Check**, the **Console** key, the OpenModelica key, notifications and the panel keys. Below it are three parts: **Files** and **Library** at the left, the model in the middle, and the source and **Simulate** at the right. Each side part folds to a slim bar. In a narrow window they fold by themselves.

{kbd}`Ctrl Shift F` is **Focus mode**: the model gets the whole window. The same key brings the parts back.

> [!note] Picture: articula-interface-top-bar
> **Shows:** the bar at the top of the window.
> **State:** the hub `Furuta Lab` open with a model; no notification; at its right end the Console key without a count.
> **Labels:** 1 the menus, 2 the hub or folder, 3 **Check**, 4 the Console, 5 OpenModelica, 6 notifications, 7 the panels.
> **Crop:** the bar.
> **Alt:** The bar with the menus, the hub, and the keys at its right end.
> **Caption:** The bar.

See also: [[reference/shortcuts|Shortcuts]], [[reference/commands|Commands]].

## Start page

Shown when no folder, hub or file is open. It opens a folder or a file, makes a new model, opens a hub, and lists what was opened recently. A `.mo` file dropped on it opens.

See also: [[guides/organise/open-and-save|Open and save]].

## Files

The folder or hub as packages and classes, in the order of each `package.order`, with the other files below. The head has **Collapse all**, **New class…**, **New package…** and **⋯** (undo and redo, **Trash (n)…**). A row's menu has **Check all** (packages), **New class…**, **New package…**, **Open**, **Rename…**, **Duplicate…**, **Make a package from these…**, **Copy path** and **Move to trash**. A click opens a model in a preview tab.

{kbd}`Ctrl B` shows or hides it. {kbd}`Ctrl Shift E` shows it and moves the focus there.

See also: [[guides/organise/manage-files|Manage files]].

## Library

The loaded libraries as a tree, with the parts of the chosen package as cards, and a search. A card shows the class's icon, description and connectors. Drag it onto the diagram, or double-click it to place it. Its menu has **Add to** the model, **Open (read-only)**, **Duplicate into the workspace…**, **Extend into a new model…**, **Documentation** and **Copy name**.

See also: [[guides/write/use-a-library-class|Start from a library class]].

## Example banner

A line at the top of the model says that it is an example, and copies it to a folder. An example is read-only.

See also: [[guides/organise/open-examples|Open and copy an example]].

## The model's libraries

The line at the top of a model that uses libraries you don't have, one row for each, with **Install**, **Update**, **Install all**, **Find in Packages…** and **Details**. **×** hides it until the file opens again.

See also: [[guides/organise/manage-libraries|Install Modelica libraries]].

## The model

The open model, in the view you choose: **Diagram**, **Icon**, **3D** or **Text**. A class offers only the views it can use: a connector, record or function has no diagram, for example. Open models are tabs above it.

On the model, {kbd}`F1` shows the class's documentation.

See also: [[guides/write/draw-a-diagram|Draw a diagram]], [[guides/write/edit-as-text|Write a model as text]], [[guides/write/draw-an-icon|Draw an icon]], [[guides/see-results/view-in-3d|Watch a model in 3D]].

## The notch

A small panel at the foot of the model. Closed, it shows the balance or the errors, or the run's progress. Open (point at it, click it or press {kbd}`Ctrl .`), it has **Simulate** or **Stop**, the model to run when more than one is open, the stop time, the solver chip, the balance, a **Fix** for an unconnected port, and the **⋯** menu: **Export station…**, **Start in Simplicial** or **Restart the station**, **Open in Simplicial**, **Stop the station** and **Check model**.

See also: [[guides/run/simulate|Simulate]], [[concepts/balance|Balance]].

## Source and Simulate

The part at the right. It shows the source (the model's text, the flat model or the C++) and the plots, or one of them (**Source only**, **Source and plots**, **Plots only**). It holds the input signals, the plot tabs, the run chips and the variables list with the parameters. On the **Icon** view it holds the icon tools. {kbd}`Ctrl Alt B` shows or hides it.

See also: [[guides/see-results/plot-results|Plot results]].

## Variables sheet

Opened with {kbd}`Alt V`. The **variables** tab lists every top-level variable, then each part's parameters, and the model's **Entry points** (inputs and outputs). The **paperboat** tab says which parameters Paperboat sets and places the block's pins.

See also: [[guides/write/choose-the-interface|Choose inputs, outputs and Paperboat parameters]].

## Command search

{kbd}`Ctrl K` searches the commands, the classes and files of the folder, and the examples.

See also: [[reference/commands|Commands]].

## Settings

{menu}`File > Settings…` or {kbd}`Ctrl ,`. Pages: **General**, **Articula**, **Editor**, **Hub** (only in a hub) and **Shortcuts**.

See also: [[reference/settings|Settings]].

## About Articula

{menu}`Help > About Articula`: the version of Articula and of OpenModelica, Paperboat, the protocol, and the credits.

## Help

{menu}`Help > Help…` or {kbd}`F1`. With the focus on the model it shows the class's documentation and guides for the canvas. On a panel or dialog it opens that one's section on this page.

## Console

{kbd}`` Ctrl ` ``. The **Log** tab shows OpenModelica's output as it works. The **Messages** tab shows errors and warnings, and has **Check model**. The key in the top bar carries the count of errors.

See also: [[guides/run/check-a-model|Check a model]].

## New model

{kbd}`Ctrl N`. A name, by default `NewModel`, and **Create**.

## New class

{kbd}`Ctrl Shift N`. Name, kind, package, optional base class, the file, and a preview.

See also: [[guides/write/make-a-class|Make a model or another class]].

## New package

Asks a package name and makes the package.

See also: [[guides/write/make-a-class|Make a model or another class]].

## Duplicate a class

Asks the new class's name. The copy needs a different name.

## Rename a class

Asks the new name. The file and the class are renamed, and the place in `package.order` is kept.

## Duplicate or extend a library class

Opened from a library card. It makes your own class as a copy of, or an extension of, the library class.

See also: [[guides/write/use-a-library-class|Start from a library class]].

## A part's parameters

Opened by double-clicking a part. It has tabs and groups as the class's `Dialog` annotations say, a **Modifiers** field for any Modelica modification, and **OK** and **Cancel**. An **Initialization** tab shows for variables with `showStartAttribute`.

See also: [[guides/write/set-parameters|Set a part's parameters]].

## Load a library

{menu}`Model > Load a library…`. A list of common libraries, and a field for a name or a `package.mo` in the folder.

See also: [[guides/organise/manage-libraries|Manage libraries]].

## Modelica libraries

{menu}`Model > Libraries…`. **Installed** lists your libraries; **Add libraries** lists the OpenModelica index, with versions. **Reload** and **Upgrade all**.

See also: [[guides/organise/manage-libraries|Manage libraries]].

## Simulation setup

{menu}`Model > Simulation setup…`. Tabs **General**, **Output** and **Simulation flags**, and **Keep in the model**.

See also: [[reference/simulation-settings|Simulation settings]].

## Export and import

{kbd}`Ctrl E`, {menu}`Model > Export as` or {menu}`Model > Import`. The kinds are listed at the left. The right side has the options, where the file goes, and **In a terminal**: the same export as a command. A kind that cannot be chosen is greyed and says why.

See also: [[guides/share/index|Share]].

## Replace a file

Asked before an export writes over a file: **Replace** or **Cancel**.

## Trash

{menu}`⋯ > Trash (n)…` in Files. **Restore**, **Delete forever** and **Empty trash**.

See also: [[guides/organise/manage-files|Manage files]].

## Open a model

{kbd}`Ctrl O` outside a hub: the system's file dialog, or a connection to a hub.

## Open from the hub

In a hub, **Open** shows the `.mo` files and the folders that hold them, with date and size. **All files** shows the rest.

## Save as in the hub

In a hub, **Save as** picks a place inside it. A name that is taken turns **Save** into **Replace**.

## Export place in the hub

**Change…** in the export dialog, in a hub: picks a place inside the hub.

## Type a path

In a browser, which has no system dialog with real paths, you type the path.

## Copy an example

Asks the folder for your copy of an example.

See also: [[guides/organise/open-examples|Open and copy an example]].

## Choose a folder

Picks a folder, for **Open folder…** and for the place of a new package.

## Make a package

The files, what the package will hold, name, version, licence, where it goes, and **Install it for me now**.

See also: [[guides/organise/make-a-package|Make a Paperboat package]].

## Save changes

Asked before closing a model, folder or hub with unsaved changes: **Save**, **Don't save** or **Cancel**. If another window has switched hubs, it offers to go back, open the new hub, discard or copy your changes.

## Open an example of a missing package

Says what the package adds and offers **Install and open**.

## Install the Modelica Standard Library

Asked once, with no Modelica Standard Library: **Install** or **Not now**. With your own copy in the way: **Replace** or **Keep mine**. If a replacement fails, your copy is put back.

## Switch app

{kbd}`Alt A`: the apps running on this folder or hub, and its recent files.

## Articula stopped

Shown when the page loses Articula's server. Start Articula again from the Launcher.

See also: [[troubleshooting|Troubleshooting]].

> [!note] Picture: articula-interface-files
> **Shows:** Files with a package, a model with a change and other files.
> **State:** the example *03 Tank loop* copied to a folder `tank-loop`, under Git, `Tank.mo` changed and saved; `Basics` unfolded; a folder `stations` below.
> **Labels:** 1 the tabs, 2 the number of classes, 3 **New class…**, 4 **New package…**, 5 the menu with undo and the trash, 6 a package, 7 the kind of a class, 8 changed since the last commit.
> **Crop:** Files.
> **Alt:** Files with a package, letters for the kinds of class, and a mark at a changed model.
> **Caption:** Files.

> [!note] Picture: articula-interface-diagram
> **Shows:** a diagram with the controls around it.
> **State:** the example *04 DC motor* copied to a folder `motor`, `DCMotor` open and `Rotor`, a second model, as tabs; the **Diagram** view; `resistor` selected with its popover.
> **Labels:** 1 the open models, 2 a new model, 3 the views, 4 the popover of a part, 5 help and zoom, 6 text, rectangle and line, 7 the map, 8 the notch.
> **Crop:** the middle of the window.
> **Alt:** A diagram with tabs above it, a popover on a part and small keys at its foot.
> **Caption:** The model in the Diagram view.

> [!note] Picture: articula-interface-notch
> **Shows:** the open notch of a circuit without a ground.
> **State:** the model `RC` of the tutorial *Build an RC circuit from parts* before its ground is added, checked; the notch open.
> **Labels:** 1 **Simulate**, 2 the stop time, 3 the solver, 4 the balance, 5 a hint with its **Fix**, 6 the **⋯** menu.
> **Crop:** the notch.
> **Alt:** The open notch with Simulate, stop time, solver, balance and a hint with Fix: Ground.
> **Caption:** The open notch.

> [!note] Picture: articula-interface-simulate
> **Shows:** Source and Simulate after two runs.
> **State:** the example *02 Mass-spring-damper* copied to a folder `spring`, `MassSpringDamper` open; run once, then re-simulated with `d` = 2; the panel on **Both**; two plots.
> **Labels:** 1 source, both or plots, 2 the flat model or the C++, 3 the plots, 4 time or x–y, 5 **CSV**, 6 the runs, 7 the filter, 8 the parameters, 9 the variables.
> **Crop:** the panel.
> **Alt:** The flat model, a plot of two runs, and a list of variables and parameters.
> **Caption:** Source and Simulate after two runs.

## See also

- [[reference/shortcuts|Shortcuts]]
- [[reference/commands|Commands]]
- [The window (Paperboat)](pb:paperboat/reference/interface)
