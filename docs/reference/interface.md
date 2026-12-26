---
help: ["articula.page.start#start-page", "articula.panel.files#files", "articula.panel.library#library", "articula.panel.example-banner#example-banner", "articula.panel.model-needs#the-models-libraries", "articula.panel.stage#the-model", "articula.panel.notch#the-notch", "articula.panel.simulate#simulate", "articula.panel.variables#variables-sheet", "articula.dialog.search#search", "articula.dialog.settings#settings", "articula.dialog.about#about-articula", "articula.dialog.help#help", "articula.dialog.console#console", "articula.dialog.new-model#new-model", "articula.dialog.new-class#new-class", "articula.dialog.new-package#new-package", "articula.dialog.duplicate#duplicate-a-class", "articula.dialog.rename#rename-a-class", "articula.dialog.extend#duplicate-or-extend-a-library-class", "articula.dialog.component#a-parts-parameters", "articula.dialog.load-library#load-a-library", "articula.dialog.libraries#modelica-libraries", "articula.dialog.simulation-setup#simulation-setup", "articula.dialog.transfer#export-and-import", "articula.dialog.replace-file#replace-a-file", "articula.dialog.trash#trash", "articula.dialog.open-local#open-a-model", "articula.dialog.open-from-hub#open-from-the-hub", "articula.dialog.save-to-hub#save-as-in-the-hub", "articula.dialog.export-to-hub#export-place-in-the-hub", "articula.dialog.typed-path#type-a-path", "articula.dialog.copy-example#copy-an-example", "articula.dialog.choose-folder#choose-a-folder", "articula.dialog.make-package#make-a-package", "articula.dialog.unsaved#save-changes", "articula.dialog.example-offer#open-an-example-of-a-missing-package", "articula.dialog.msl-offer#install-the-modelica-standard-library", "articula.dialog.app-switcher#switch-app", "articula.dialog.server-gone#articula-stopped"]
---

# Interface

The parts of Articula's window and its dialogs, one after the other. Press {kbd}`F1` in a panel or a dialog, and its section opens here.

What all apps of Paperboat share, such as the menus, the search, the trash and the preview tabs, has its own page in the Paperboat guide: [Interface](pb:paperboat/reference/interface).

## The window

The model stands in the middle, and what you need for it around it.

> [!note] Picture: articula-getting-started-window
> **Shows:** the same picture as in [[getting-started|Getting started with Articula]].
> **Alt:** The Articula window with the diagram of an electric circuit, a plot of a voltage beside it and the card of a run.
> **Caption:** An electric circuit after a run: its parts in the middle, the voltage of its capacitor in a figure, and the card of the run at the right.

| Part | What it is for | Show and hide |
| --- | --- | --- |
| The bar | The menus (1), the folder or hub (2), and at its right end a few keys (8) | |
| [Files](#files) (3) | The models of your folder or hub | {kbd}`Ctrl B` |
| [Library](#library) (3) | The parts that you build with | {kbd}`Ctrl B`, then the tab |
| [The model](#the-model) (5) | The open model as a diagram, an icon, in 3D or as text (4) | |
| [The notch](#the-notch) (6) | Simulate, the stop time, the solver and the check | {kbd}`Ctrl .` |
| [Simulate](#simulate) (7) | The runs, the parameters and the variables of the model, with the figure of a run beside them | {kbd}`Ctrl Alt B` |
| [Variables sheet](#variables-sheet) | What the model declares, and how it looks as a station | {kbd}`Alt V` |
| [Console](#console) | What OpenModelica says, and what is wrong with the model | {kbd}`` Ctrl ` `` |

A hidden part leaves a slim bar at its side, which brings it back. In a narrow window the parts fold by themselves, so that the model keeps its room. Drag the edge between two parts to give one of them more room, and double-click the edge for the usual width.

{kbd}`Ctrl Shift F` is the *focus mode*: the model gets the whole window, and the same key brings the rest back.

![The bar with the menus, the hub, and the keys at its right end.](../shots/articula-interface-top-bar-light.webp)

*The bar.*

The bar has the menus (1) and the folder or hub (2) at the left, as [in every app](pb:paperboat/reference/interface#the-bar). At its right end are these keys:

| Key | What it does |
| --- | --- |
| **Check** (3) | Checks the open model, as {kbd}`Ctrl Shift C` does |
| Console (4) | Opens the [Console](#console). A red number counts the errors in it |
| OpenModelica (5) | Lists its version, how it runs and what it is doing. **Libraries…** in the list opens the [Modelica libraries](#modelica-libraries) |
| Notifications (6) | What happened, the newest first |
| Discs with initials | For the guests of a [[guides/share/work-in-a-shared-hub\|shared hub]]: who else is there, and which file each has open |
| Panels (7) | Shows and hides **Files and library** and **Simulate** |

## Start page

What the window shows while no folder is open.

![The Start page with keys to open a folder or a file, and a list of recent ones.](../shots/articula-open-and-save-start-light.webp)

*Without a folder, Articula shows its Start page.*

| Control | What it does |
| --- | --- |
| **Open folder…** {kbd}`Ctrl Shift O` | Opens a folder with all its models |
| **Open file…** {kbd}`Ctrl O` | Opens one `.mo` file, and the folder or hub that it lies in |
| **New model** {kbd}`Ctrl N` | Makes an empty model |
| **Connect to a hub…** | Opens one of your hubs. The key is there in a Paperboat window when Malachite is installed |
| The list at the right | The folders and hubs that you had open in any app, and your last models |

You can also drop a `.mo` file on the page. Articula opens a copy of it, in its own folder `Documents/paperboat/articula`.

Task: [[guides/organise/open-and-save|Open and save models]].

## Files

The classes of the folder or hub as a tree, packages with their classes inside, and the other files below them. A letter tells the kind of a class: **M** model, **B** block, **C** connector or class, **R** record, **F** function, **T** type. A package has a box. A model in a subfolder that is no package stands among the other files, as `Tank.mo`, with the same menu. What another program writes into the folder shows up by itself.

![A package with models, a record, a function and a connector in Files, and the diagram of its top model.](../shots/articula-organise-files-light.webp)

*The package `Basics` in Files. The letter tells the kind of each class.*

| At the top of the panel | What it does |
| --- | --- |
| The number beside **Files** | Counts the classes |
| **New class…** {kbd}`Ctrl Shift N` | Opens the dialog [New class](#new-class) |
| **New package…** | Asks for a name and [makes a package](#new-package) |
| **⋮** | **Modelica files only**, **Collapse all**, undo and redo of your last steps in Files, and **Trash (n)…** |

| In the menu of a row | What it does |
| --- | --- |
| **Check all** | On a package: checks every class in it, and marks each with the result |
| **New class…**, **New package…** | Makes one in the package of the row |
| **Open** | Opens the class in a tab, as a click does |
| **Rename…** {kbd}`F2` | [Renames](#rename-a-class) the class and its file |
| **Duplicate…** | Makes a [copy](#duplicate-a-class) of the class |
| **Make a package from these…** | Makes a [package](#make-a-package) to share from the chosen classes |
| **Copy path** | Copies where the file is, for a terminal |
| **Move to trash** {kbd}`Del` | Deletes the class. It can be brought back |

A click on the file of another app shows what it is, with a key that opens it there, for example **Open in Simplicial**. In an example, which can't be changed, only **Open**, **Copy path** and **Check all** are left.

Task: [[guides/organise/manage-files|Manage files]]. The keys of the tree are [the same in all apps](pb:paperboat/reference/interface#files).

## Library

The parts that you can place on a diagram: the Modelica Standard Library, the other libraries in use, and your own classes. The tree shows the packages. Choose one, and its classes stand beside it as cards. Every library that is installed has a row. Articula reads a library when you open its row, in the version that the open model names, or else the newest; the row says *reading…* meanwhile. Your own packages have their names there, and single classes are under **Project**, both once you have opened them or a model that uses them.

![The card of an inertia with a menu: add, open, duplicate, extend, documentation, copy name.](../shots/articula-use-a-library-class-card-light.webp)

*The menu of a card opens the class, copies it or extends it.*

| Control | What it does |
| --- | --- |
| **Search components, ports, domains…** | Finds a class by its name, its description, a connector or a field, such as `rotational`. With a package chosen it searches there first. It doesn't look into a library that hasn't been read |
| A card | Shows the icon, the name, the package, a few words and the connectors of a class. Drag it onto the diagram, or double-click it |
| **Add** | Places the part on the diagram |
| **⋮** on the card, or a right click | **Add to** the open model, **Open (read-only)**, **Duplicate into the workspace…**, **Extend into a new model…**, **Documentation** and **Copy name** |

Tasks: [[guides/write/draw-a-diagram|Draw a diagram]], [[guides/write/use-a-library-class|Start from a library class]].

## Example banner

The line above an example. An example can be run and looked at, and stays as it is. **Copy to a folder…** makes a copy that you can change and opens it; when a folder of yours was open before, the key names it.

Task: [[guides/organise/open-examples|Open an example]].

## The model's libraries

The lines above a model that uses libraries you don't have, one line for each.

![A line above a model names a library that is missing, with its version.](../shots/articula-manage-libraries-notice-light.webp)

*The model opens. The line above it names the library that is missing.*

| Control | What it does |
| --- | --- |
| **Install …**, **Update …** | Gets the library in the version that the model asks for, from a Paperboat package or from the index of OpenModelica, and checks the model again |
| **Install all** | Gets all of them, when there are several |
| **Find in Packages…** | Stands beside a library that neither of them has. It opens the Launcher to look for one |
| **Details** | After a failure: all that the installer said |
| **×** | Hides the lines until the file is opened again |

Task: [[guides/organise/manage-libraries|Install Modelica libraries]].

## The model

The middle of the window. Every open model has a tab with the letter of its kind, as in Files, and the views (1) stand at the right of the tabs. A class offers those that fit its kind.

![A diagram with one wire selected and small squares on it.](../shots/articula-draw-a-diagram-canvas-light.webp)

*Drag a square on the selected wire to move that stretch.*

| View | What it shows | For |
| --- | --- | --- |
| **Diagram** | The parts and the wires between them | models and blocks |
| **Icon** | The symbol of the class on the diagrams of others | models, blocks and connectors |
| **3D** | The bodies of the last run, in motion | models with parts from `MultiBody` |
| **Text** | The text of the file | every class |

A file with a mistake in its text has only **Diagram** and **Text**. It opens in **Text** at the mistake, and the diagram names the line until it is corrected.

A name in italics marks a preview, whose place the next model takes, and a dot marks unsaved changes. The menu of a tab closes, pins and [keeps](pb:paperboat/reference/interface#preview-tabs) it. **+** opens a `.mo` file. One model always stays open.

| On the diagram | What it does |
| --- | --- |
| **?** {kbd}`?` | Lists what the pointer and the keys do |
| A part (2) | Click it to see its values, and double-click it for all of them. Drag it to move it |
| A wire (3) | Click it to select it, and drag one of its squares to move a stretch. A new one starts at a connector |
| Zoom out, zoom in, fit | Change how much of the diagram you see |
| **T**, **▭**, **╱** (4) | Put a text, a rectangle or a line on the diagram: choose one, then click the place. Drag it to move it and its squares to change its size, and double-click a text to change its words |
| The map (5) | Shows the whole diagram. Click in it to go there |
| {kbd}`/` | Finds a part and places it. With a wire selected, the part goes into the wire |

| In 3D | What it does |
| --- | --- |
| Play and pause {kbd}`Space`, step forward | Plays the run, or shows it one output after the other |
| The slider | Goes to a time |
| **1×**, **loop** | The speed, and whether it starts again at the end |
| **Persp**, **Iso** | A view with perspective, or one in which parallel lines stay parallel |
| **Grid**, **Axes** | Show the floor, and the axes of the world: x red, y green, z blue |
| The cube, the house {kbd}`F` | Turn the view, and bring back the first one |

At its top the **Text** view has a switch: **Model** is the text of the file, **Flat model** the equations of the whole model in one list, and **C++** the program that is made from them. **Copy** takes what you see, **Save** writes the text into the file, and the word *unsaved* stands there while the two differ. A class of a library opens in a tab with a lock: it can be read, and **Duplicate…** and **Extend…** above it make a class of your own.

On the model, {kbd}`F1` opens the documentation of the selected part.

Tasks: [[guides/write/draw-a-diagram|Draw a diagram]], [[guides/write/edit-as-text|Write a model as text]], [[guides/write/draw-an-icon|Draw an icon]], [[guides/see-results/view-in-3d|Watch a model in 3D]].

## The notch

The small panel at the foot of the model. It opens when you point at it or press {kbd}`Ctrl .`, and by itself when a run starts.

> [!note] Picture: articula-simulate-done
> **Shows:** the same picture as in [[guides/run/simulate|Simulate a model]].
> **Alt:** The open notch with Simulate, the stop time and the solver, beside a plot and the card of a run.
> **Caption:** The notch after a run, ready for the next one.

| Control | What it does |
| --- | --- |
| **Simulate** (1), **Stop** | Starts a run, as {kbd}`Ctrl R` does, and ends it |
| **Re-simulate**, **Revert** | After you changed a parameter: runs with the new value without building again, or goes back to the values of the run you see |
| The name of a model | With several models open: which of them runs. Two of the same name show their folders too, such as *Tank (one)* |
| **stop** (2) | The time at which the run ends, in seconds. {kbd}`Enter` starts the run |
| The solver and its tolerance (3) | Opens [Simulation setup](#simulation-setup) |
| **23 / 23** (4) | The number of equations and of unknowns, or what is wrong with them. Both must be equal |
| **unconnected**, with **Fix: Ground** or **Fix: Fixed** | Names a connector that nothing is wired to, and adds the part that holds it. With several, the list has a key for each |
| **⋮** (5) | [**Export station…**](#export-and-import), **Start in Simplicial** and **Check model**. While a station runs also **Restart the station**, **Open in Simplicial** and **Stop the station**. The last line counts the parts that aren't drawn |

Closed, the notch shows the most important thing about the model:

| It says | It means |
| --- | --- |
| *balanced* | The model has as many equations as unknowns |
| *checking* | OpenModelica is counting |
| *not checked* | The text has changes that no check has seen, or the class has no equations to count, as a connector |
| *text doesn't parse* | The text has a mistake, and runs wait until it is mended |
| *1 error* | The equations and the unknowns don't match, or a connector needs a part |
| *V1.V needs a value* | A parameter has none, neither from you nor from its class |
| *Re-simulate · 1 changed* | A parameter has another value than in the last run |
| *Stopped at 30.2 s*, *Init failed* | The last run ended early, or never started |
| A time that counts up | A run is going, or a station is being built |

Tasks: [[guides/run/simulate|Simulate a model]], [[guides/run/check-a-model|Check a model]]. Concept: [[concepts/balance|Balanced models]].

## Simulate

The panel at the right, with the runs of the model, and under them its parameters and variables. The figure of a run opens between this panel and the diagram. On the **Icon** view the panel holds the drawing tools instead.

> [!note] Picture: articula-interface-simulate
> **Shows:** the figure of two runs of the mass on its spring, and the Simulate panel with their two cards, the parameters and the variables.
> **State:** the example 02 Mass-spring-damper, run, then `d` set to 2 under the cards and **Re-simulate**. The card of the first run is open and the second is ticked.
> **Labels:** 1 a run card, 2 the pin and the × on a card, 3 Filter variables, 4 Parameters, 5 the list of variables, 6 the key that saves the curves, 7 the tabs of the plots and +, 8 time and x–y, 9 the table of what differs
> **Crop:** the figure and the Simulate panel.
> **Alt:** A figure with curves of two runs, a table of the value of d, and a panel with two run cards, parameters and variables.
> **Caption:** Two runs: their cards at the right, their curves in one figure.

| In the panel | What it does |
| --- | --- |
| Input signals | One row for each input of the model, at the top: a constant, a step, a ramp or a sine |
| A run card (1) | A click opens the figure of the run and closes it again. The tick on it takes the run into the figure that is open |
| The pin and the × on a card (2) | Keeps the run with the folder, or deletes it. The × beside the name of the model deletes all of its runs that aren't pinned |
| **Filter variables** (3) | Finds a variable by a part of its name |
| **Parameters** (4) | The values that the next run takes. **Keep in model** writes a changed one into the model |
| The variables (5) | Tick one to plot it |

| In the figure | What it does |
| --- | --- |
| **Save the plotted curves (CSV)** (6) | Saves the curves you see as a table |
| The plots (7), **+** | A tab for each plot, and a new one |
| **time**, **x–y** (8) | A variable over time, or one variable over another |
| The table (9) | With several runs: the parameters that differ. A click on the number of a run takes it out |
| Wheel, drag, {kbd}`Z` | Zooms, moves, zooms to a box |
| {kbd}`C` | Sets two cursors, and reads the values and the distance between them |
| {kbd}`G` | Shows the grid |
| {kbd}`A`, or a double click | Shows the whole curve again |

Tasks: [[guides/see-results/plot-results|Plot results]], [[guides/see-results/compare-runs|Compare runs]], [[guides/run/change-parameters|Run again with other values]], [[guides/run/drive-inputs|Give an input a signal]].

## Variables sheet

The list of what the model declares and what it inherits, and its look as a Paperboat block. {kbd}`Alt V` opens it over the right panel.

![A list of the variables of a tank, with its entry points.](../shots/articula-choose-the-interface-sheet-light.webp)

*The Variables sheet lists what the model declares. Inputs and outputs are under **Entry points**.*

| On **variables** | What it does |
| --- | --- |
| **Filter variables…** | Finds a variable by its name, its type or its words |
| **+ variable** | Adds a parameter to the model |
| The name and the value of a parameter | Change them in their fields. The equations follow a new name |
| **×** | Takes the parameter, the input or the output out of the model |
| **components** | The variables of each part, to look at |
| **Entry points** | The inputs and outputs that the model declares itself |

| On **paperboat** | What it does |
| --- | --- |
| **passthrough**, **off** | Whether a parameter becomes a property of the exported station, or stays inside the model. The key of an inherited one is grey, and pointing at it names the class in which you change it |
| **Paperboat block** | The block that Simplicial draws, with a side and a position from 0 to 100 for each pin. Inherited inputs and outputs are listed too; their place is set in the class that declares them |
| **Save pins** | Writes the places of the pins into the model |

Task: [[guides/write/choose-the-interface|Choose inputs and outputs]].

## Search

{kbd}`Ctrl K` opens one search for commands, parts of the Modelica Standard Library, your files, settings, examples and the pages of this guide. It also finds the other Paperboat apps, their examples, and packages that you don't have. You type what you want to do, in your own words: *abort run* finds **Cancel simulation**, and *create* finds **New model**.

![Search with a list of examples.](../shots/articula-open-examples-search-light.webp)

*Type the name of an example, or a word of it.*

| Part | What it does |
| --- | --- |
| **Lately** | The commands you used last, as long as you haven't typed anything |
| **First steps** | What most people need first: place a resistor, run the model, the libraries, the help |
| The headings | What kind of thing the rows below are. {kbd}`Tab` shows only those under the heading of the chosen row, and all of them when you press it again |
| **Parts**, **Files** | A part, which {kbd}`Enter` places on the diagram, or a file, which it opens |
| **Apps** | Another Paperboat app, which {kbd}`Enter` opens on your folder. Its examples stand among the commands, with its name |
| **Settings** | One setting, found by its name or by another word, such as *font size*. {kbd}`Enter` opens the Settings at its page |
| **Guide** | A page of this guide, which opens in your browser |
| **Not installed** | Something that a package you don't have brings. {kbd}`Enter` says which package, and asks before it installs it |
| A grey row | A command that can't be used now. The reason stands below the list |
| The foot | What {kbd}`Enter` does with the row |

[The search of every app](pb:paperboat/reference/interface#search) has more. All commands: [[reference/commands|Commands]].

## Settings

{menu}`File > Settings…` ({kbd}`Ctrl ,`) has the pages **General**, **Articula**, **Editor** and **Shortcuts**, and in a hub also **Hub**. A change takes effect at once.

All settings: [[reference/settings|Settings]].

## About Articula

{menu}`Help > About Articula` shows the versions of Articula, Paperboat and OpenModelica. **Copy version info** copies them for a report, **Check for updates** opens the list of releases. Below are the programs and libraries that Articula is built on, each with its licence.

## Help

{menu}`Help > Help…` finds what the authors of the libraries wrote about their classes. Type a name such as `Resistor`, and choose the class in the list. {kbd}`F1` with a part selected opens the Help with the name of its class.

## Console

A window with what OpenModelica said. {kbd}`` Ctrl ` `` opens and closes it.

![An error card in the Console with the name that was not found and a link to its line.](../shots/articula-check-a-model-messages-light.webp)

*A message says what is wrong and where. Its link opens the line.*

| Control | What it does |
| --- | --- |
| **Log** | Every line that OpenModelica and Articula wrote, the newest at the end. **Copy all** copies them |
| **Messages** | The errors and warnings of the model, and what the last run said, as cards. A click on the file and line of a card opens that place in the text |
| **all**, **errors**, **warnings** | Which cards you see |
| **Check model** | Checks again |

Task: [[guides/run/check-a-model|Check a model]].

## New model

{menu}`File > New model` ({kbd}`Ctrl N`) asks for a name and makes an empty model of that name in the open folder. A name that a file there has already is refused.

## New class

{menu}`Model > New class…` ({kbd}`Ctrl Shift N`) makes a model, a block, a connector, a record or a function.

![The dialog New class with a name, five kinds, a package and a preview of the text.](../shots/articula-make-a-class-new-class-light.webp)

*A model `Valve` in the package `Tanks`. The preview shows the text that Articula writes.*

| Field | What it takes |
| --- | --- |
| **name** | A name of letters, digits and `_` that starts with a letter |
| **kind** | What the class is |
| **package** | The package that it goes into, or the folder itself |
| **base class (optional)** | A class to start from. The new one extends it |
| **file**, **skeleton** | Show where the class goes, and the text that Articula writes |

Task: [[guides/write/make-a-class|Make a model or another class]].

## New package

Asks for a name and makes a package: a folder with a file `package.mo`. Classes inside it have the name of the package in front of theirs, such as `Tanks.Pipe`.

Task: [[guides/write/make-a-class|Make a model or another class]].

## Duplicate a class

Asks for the name of the copy, and makes it beside the original. The copy is a file of its own.

## Rename a class

Asks for the new name. The class and its file get it, and the class keeps its place in its package. Models that use the class still have the old name in their text, and you change it there. A package can't be renamed in Articula.

## Duplicate or extend a library class

Makes a class of your own from one of a library. It opens from the card in the Library, or from the library class itself.

| Field | What it takes |
| --- | --- |
| **As** | **Copy** takes the whole text over, so that you can change it. **Extend** makes a class that adds to the library's |
| **Name** | The name of your class |
| **Into** | A package of yours, or the folder itself |

Task: [[guides/write/use-a-library-class|Start from a library class]].

## A part's parameters

A double click on a part opens all its parameters, in the tabs and groups that the authors of its class chose.

![The dialog of an inertia with its moment of inertia and the start values of its angle and speed.](../shots/articula-set-parameters-dialog-light.webp)

*A double click opens every parameter of a part, with its start values.*

| Control | What it does |
| --- | --- |
| A field | Takes a number or an expression, which may call a function such as `sqrt(2)`. While it is empty, it shows the value of the class in grey |
| **×** | Goes back to the value of the class |
| **start**, **fixed** | Under **Initialization**: where a run begins, and whether it must begin exactly there |
| **Modifiers** | Takes anything else, as Modelica text, for example `v(start = 0, fixed = true)` |
| The line at the foot | The declaration as it is going to stand in the text |
| **OK**, **Cancel** | Writes all changes in one step, or drops them |

Task: [[guides/write/set-parameters|Set the parameters of a part]].

## Load a library

{menu}`Model > Load a library…` makes a library known to OpenModelica, and lists it in the **Library** tab: one of the list, or another by its name, or by the path of a `package.mo` in the open folder, such as `Pumps/package.mo`.

Task: [[guides/organise/manage-libraries|Install Modelica libraries]].

## Modelica libraries

{menu}`Model > Libraries…` lists the libraries on your computer and installs others. They serve every folder and hub.

![The dialog Modelica libraries with the installed libraries and their versions.](../shots/articula-manage-libraries-dialog-light.webp)

*The libraries on this computer. **Add libraries** lists those of the OpenModelica index.*

| Control | What it does |
| --- | --- |
| **Installed** | Your libraries with their versions |
| **Reload** | Reads the list again |
| **Upgrade all** | Installs the newest version of each |
| **Add libraries** | The libraries of the OpenModelica index. Choose one to see its versions and add it |

Task: [[guides/organise/manage-libraries|Install Modelica libraries]].

## Simulation setup

{menu}`Model > Simulation setup…`, or the solver in the notch, says how a model is solved and what a run writes.

![The Simulation setup dialog with the solver, the tolerance, the number of output intervals and the start time.](../shots/articula-set-up-a-simulation-dialog-light.webp)

*The first tab holds what matters for most runs.*

| Control | What it does |
| --- | --- |
| **General** | The solver, the tolerance, the output intervals and the start time |
| **Output** | What goes into the file of results |
| **Simulation flags** | Options for OpenModelica's solver and its log |
| **Keep in the model** | Writes the settings into the model, where OMEdit reads them too. Off, they stay in this browser, with the file of the model |
| **Defaults** | Goes back to the usual settings |

Every setting: [[reference/simulation-settings|Simulation settings]]. Task: [[guides/run/set-up-a-simulation|Set up a simulation]].

## Export and import

{menu}`Model > Export…` ({kbd}`Ctrl E`), {menu}`Model > Export as` and {menu}`Model > Import` open one dialog. The kinds stand at the left, the options of the chosen one at the right. A grey kind can't be chosen now, and says why when you point at it.

![The export dialog with the station chosen and the file it goes to.](../shots/articula-export-a-station-dialog-light.webp)

*The station goes to the folder `stations`.*

| Control | What it does |
| --- | --- |
| **Save to** | The file that is written. In a hub, **Change…** picks another place |
| **In a terminal** | The same export as a command, with a key that copies it |
| The key at the foot | Starts the export or the import. It is named after the kind, for example **Export FMU** |
| **Stop** | Ends an export that is going. A file that was there before stays |

Tasks: [[guides/share/index|Export and share models]].

## Replace a file

Asks before an export writes over a file that is there. **Replace** writes it, **Cancel** goes back to the dialog, where you can give another name.

## Trash

The classes that you deleted in Files, the newest first. It opens from **⋮** in Files. A folder keeps them for 30 days, a hub for as long as **Keep in Trash** in its settings says.

![The trash with two models and keys to restore or delete them.](../shots/articula-manage-files-trash-light.webp)

*Deleted models stay in the trash of a folder for 30 days.*

| Control | What it does |
| --- | --- |
| **Restore** | Puts the class back where it was |
| **×** | Deletes this one for good, after a question |
| **Empty trash…** | Deletes all of them for good, after a question |

Task: [[guides/organise/manage-files|Manage files]].

## Open a model

Asks where the model is when you press {kbd}`Ctrl O` outside a hub and have Malachite: **Open a local file…** or **Connect to a hub…**. Without Malachite the file dialog opens at once.

## Open from the hub

What {kbd}`Ctrl O` opens in a hub. It lists the models of the hub, or **All files**, and finds them by name under **Find…**. A click shows the date and the size of a file, {kbd}`Enter` opens it.

## Save as in the hub

What {kbd}`Ctrl Shift S` opens in a hub. Choose a folder and type a name. When a file has that name already, the key turns into **Replace**, and the old file stays in the history of the hub.

## Export place in the hub

**Change…** in the export dialog opens it: the folders of the hub, and the name of the file to write.

## Type a path

In a browser, Articula can't open the file dialog of your system, so you type where the folder or file is. The path starts with `/` or `~`, or on Windows with a letter such as `C:\`.

## Copy an example

Asks for the folder that your copy of an example goes to.

Task: [[guides/organise/open-examples|Open an example]].

## Choose a folder

Asks for the folder in which the files of a new package are put.

## Make a package

Makes a package that others can install from the classes you chose in Files.

![The Make a package dialog with a name, the files, what they become and a licence.](../shots/articula-make-a-package-dialog-light.webp)

*The name, the files, and what they become: a Modelica library.*

| Field | What it takes |
| --- | --- |
| **Name** | The name of the package. Its version starts at 0.1.0 |
| **Files** | The classes that go in. **Add files…** lists the other models of the folder, so that you can tick them. The classes of a Modelica package need its `package.mo` |
| **It becomes** | Shows what each file is in the package, and what the package needs |
| **Licence** | What others may do with it |
| **Where** | In the hub, where everyone who opens it is offered the package, or in a folder that you pick with **Choose…** |
| **Install it for me now** | Installs the package on your computer as soon as it is made |

Task: [[guides/organise/make-a-package|Make a package]].

## Save changes

Three questions keep unsaved work from getting lost.

*Save changes to …?* comes before a model, a folder or a hub closes: **Save**, **Don't save**, or **Cancel** to stay.

*… changed on disk* comes when another program wrote the file in the meantime, and you typed in the text or changed the same thing: **Load from disk** takes the file and drops your changes, **Keep mine** writes yours over it, and **Not now** leaves both as they are until the next save.

*Your changes to … aren't saved* comes when another window of Articula has opened another folder, since all windows work on the same one. The first key goes back to yours, **Discard changes** goes along to the other.

When the file of the open model goes to the trash, or another program removes it, nothing is asked. The model stays, with a line above it: *Moved to the trash* or *This file is no longer there*. **Restore** brings the file back from the trash, **Save as…** writes the model into another one, and **Download copy** puts a copy into your downloads.

## Open an example of a missing package

Comes when you choose an example of a package that you don't have. It lists what the package brings. **Install and open** gets the package and then opens the example.

## Install the Modelica Standard Library

Comes once, at the first start. **Install** gets the Modelica Standard Library, **Not now** goes on without it. When you have a copy from somewhere else, the question is whether to put the one of the index in its place: **Replace** or **Keep mine**.

Task: [[guides/organise/manage-libraries|Install Modelica libraries]].

## Switch app

{kbd}`Alt A` lists the other apps that run on this folder or hub, and the files opened in it last. Choose one, and it comes to this window; {kbd}`Alt Left` goes back.

[Switch to another app](pb:paperboat/guides/organise/switch-app) in the Paperboat guide has more.

## Articula stopped

Comes when the program behind the window is gone, for example after it was stopped in the Launcher. **Reload** opens Articula here again as soon as it runs. What was saved is in your files.

## See also

- **Topics:** [[guides/write/index|Write models]], [[guides/run/index|Run simulations]], [[guides/see-results/index|See results]]
- **Reference:** [[reference/shortcuts|Keyboard shortcuts]], [[reference/commands|Commands]], [[reference/settings|Settings]]
- **Paperboat:** [Interface](pb:paperboat/reference/interface)
