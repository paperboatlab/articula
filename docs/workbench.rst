The workbench
=============

The window
----------

The bar holds the menus, the workspace (a folder or a hub, its menu under the chevron), **Check**, the
**Console** key (:kbd:`Ctrl \``, its count of errors on it), the runtimes key (omc's state) and the Panels key;
in a Paperboat window the window's own keys end it. Below it, three cards: **Files** and **Library** at the
left (:kbd:`Ctrl B`), the model in the middle, the source and **Simulate**'s plots at the right
(:kbd:`Ctrl Alt B`). Each card hides to a slim bar. **Focus mode** (:kbd:`Ctrl Shift F`, :kbd:`Cmd Shift F`
on a Mac, View › Focus mode) hides both side cards and the Variables sheet at once, so the model has the window; the same key opens them again as
they were, Simulate's width included. It works with the focus in the Text view too, and :kbd:`Esc` doesn't leave it. In a narrow window (from 0.3.0) the model keeps at least 420 px: Files, Simulate and the Variables sheet fold to their slim bars,
the card opened last kept longest (Simulate, when none has been opened yet). The Variables sheet is in the fit: it lies
over Simulate while Simulate is docked, takes its own room beside Simulate's slim bar once Simulate folds, and folds
too when that room isn't there; it never covers the model or a slim bar. A folded card opened again takes its place if
it fits, else it lies over the model without squeezing it, inside the window and always leaving a strip of the model
showing, and a click in the model or :kbd:`Esc` (the diagram on screen too) folds it again; a look like that doesn't
change which card the window keeps. A wider window brings back the layout you had. The **run notch** sits in the middle card's foot, as in
Simplicial (see Simulating); the Console is a window over the page, closed by :kbd:`Esc`. The tab above the model names its file.
The folder key in the bar's well (:kbd:`Ctrl Shift E`) shows **Files** and puts the focus in it;
**Switch app…** (:kbd:`Alt A`) lists the apps running on this folder or hub and its recent files, and
:kbd:`Alt Left` (or the mouse's back button) goes back to the app a morph came from.
Without a workspace the **Start** page takes the middle.

Files and Library
-----------------

The left card switches between **Files**, the workspace as packages and classes
(``package.order`` included), and **Library**, the package tree over the chosen package's components. Opening a ``.mo`` adds a tab above the stage; a model outside a package needs no package
at all, and a class inside a package is opened with its package loaded first.

From 0.5.2, in the Files tree the classes (and sub-packages) of a package that has a ``package.order`` are listed in
the order that file gives; those it doesn't list follow, alphabetically. A package without a ``package.order`` is
listed alphabetically.

**Preview tabs.** A model you only look at opens in a *preview* tab, its name in italic: a click or
:kbd:`Enter` on it in Files, a class picked in search (:kbd:`Ctrl K`), a stopped run's line in another file. The
next one opened that way takes its place; with no preview, it opens right of the shown tab. A library class
opened read-only (the Library's **Open (read-only)**, a stopped run's line in a library) is a preview too, with
its lock. The preview becomes a normal tab, where it is, when you edit the model (in the diagram or the text),
run it, double-click its tab or the file in Files, pin it, or choose **Keep open** (the tab's menu,
:kbd:`Ctrl K`, or :kbd:`Enter` on the shown preview tab). Kept library classes stand side by side, each
read-only. New class, Open file… and Save as open kept. **Keep open** in :kbd:`Ctrl K` has no key of its own.
Articula sets no limit on kept tabs: they stay until you close them. **Settings › Editor › Preview tabs** turns
previews off: every model then opens kept.

**Reveal in Files** (a tab's menu; from 0.5.1) shows the model in the tree: the Files card opens if it was folded,
the packages down to the model open, its row is chosen, scrolled into view and focused.

A Modelica library installed anywhere (the Launcher's Packages page, ``paperboat package install`` in a
terminal, another app) is loaded into the session at once and shows in the Library with no restart; a
notification says which and where it came from ("Modelica library Buildings 10.0.0 added · from the
Launcher · in the Library now, no restart"). An updated one is loaded again, so the session has the new
version ("Modelica library Buildings updated to 10.0.0 · reloaded in this session, no restart"). A removed
one stays loaded until Articula starts again.
Articula follows ``paperboatd`` while it runs and never starts it for this.

**What a model needs.** When a ``.mo`` opens, the libraries its ``uses()`` annotation names are asked of
``paperboat package check``, the one version rule every Paperboat app shares, and what you don't have shows in
a line at the top of the bay: "PumpStation.mo uses 2 libraries you don't have", or with one, "PumpStation.mo uses
Buildings, which you don't have". The model opens either way.
There is a row per library: what it wants (``Buildings 10.0.0``; a version such as ``3.2`` is read as
``3.2.0``, and one that isn't numbers wants any), its state in words, and the one install known to fit:
**Install buildings 10.0.0** (a library is offered by the package that has it), **Update ibpsa to 3.0.1**,
and **Install all (2)** with two or more. A library no index has offers **Find in Packages…** (the Launcher's
Packages page); a newer major version than the model was made with is said and nothing is offered. A library
you have shows only beside one you don't; the MSL omc has loaded says "loaded (comes with omc)".

Installing runs ``paperboat package install`` (in the background: the window stays yours; the bell and the
other apps hear it came from Articula), then loads the library into the session, as one installed anywhere
is, and the model's needs are checked again: a met row ticks, and the line goes once every need is met. A
refusal says the resolver's words on its row ("can't be installed · … · nothing was changed"), with
**Details** in the Console. **×** hides the line until the file opens again (its tab closed and opened).

**Make a package from these….** Your own models can become a package that installs for you, in every folder,
and that you can share:

1. In **Files**, choose the models: :kbd:`Ctrl` (or :kbd:`Cmd`) click adds or takes away one, :kbd:`Shift` click
   takes the run from the last one pressed, and :kbd:`Shift ↑ ↓`, :kbd:`Ctrl Space`, :kbd:`Ctrl A` and
   :kbd:`Esc` do the same from the keys. A plain click still opens a model. A class inside a one-file package
   brings its file; a package row brings none (choose its models).
2. Open the menu on one of them (a right click) and choose **Make a package from these…**; it says how many
   files. :kbd:`Ctrl K` has it too while models are chosen; with none it is greyed: "choose models in Files
   first: Shift or Ctrl click". A right click on a row that isn't chosen makes it from that row alone. An example
   is read-only, so it has no Make a package.
3. The dialog, "Make a package from 2 files", lists each file, ticked, and what takes it (a ``.mo`` is a
   Modelica library, omc's); untick one to leave it out. **It becomes** shows what the package will hold: one
   library named after the package, each part between ``-`` or ``_`` capitalised (``my-tools`` is ``MyTools``).
   A single model is wrapped in a ``package.mo``; several go each ``within MyTools``. It is asked of
   ``paperboat package make --dry-run`` again as the name and the files change, and only the latest answer
   counts. **Add files…** lists the folder's other ``.mo`` files, unticked: tick those to put in too.
4. **Name** it: a-z, 0-9 and ``-``, at most 64; until it is one, **Make package** is off, and a name it
   can't take says why. It warns when a package of that name is installed already (*A package named my-tools
   is installed*, and where it came from): a warning, not a refusal, so pick another name, or make it anyway and
   choose which to keep when it installs. If the install is then refused, the notification says the package
   was made but not installed, in the CLI's words. It starts at 0.1.0 and CC-BY-4.0, which you can change.
5. **Where:** in a hub, its ``packages/<name>/`` (added to the hub's ``hub.toml``, so it travels with the hub
   and everyone who opens the hub is offered it); otherwise a folder you choose (**Choose…**, then
   **Change…**; the last one is remembered, and in a browser you type its path). **Install it for me now** is on
   unless you turn it off.

**Make package** runs ``paperboat package make``, which copies the files and never moves them. Installed, the
library is loaded into the session at once (``loadModel(MyTools)``), and one notification says how it went, with
**Show in Packages** and **Save as .pbpkg…** (``paperboat package pack``, one file to share). A package made
but not installed says so, with the reason. A refusal is ``make``'s own words ("my-tools can't be made · … ·
nothing was written"), and nothing is written. The dialog is the kit's, the same in every Paperboat app.

**Deep packages in Files.** From 0.5.3, packages start closed but the ones holding the open model, and a model
you open later (from the Library, a search or a link) has its packages opened and its row shown. The ones you open
are kept for this workspace on this machine, and **Collapse all** at the top of Files closes them. :kbd:`Left` and
:kbd:`Backspace` go up to the package above (only :kbd:`Del` deletes). Deep down, a band over the tree names the
packages above; click one to go up to it. Long names are cut in the middle, and a row's tooltip has the whole path.
Files lists packages 64 levels deep and up to 20000 rows (before 0.5.3: 7 levels and 500 rows); a package cut
there says *not all listed* on its row.

**Move to trash, and undo in Files.** A class or a package you delete (**Move to trash**, or :kbd:`Del`)
goes to the trash, with no question: it can come back. A note at the bottom right says so, with **Undo**.
:kbd:`Ctrl Z` in the Files tree undoes the last step there and :kbd:`Ctrl Shift Z` does it again. Three
steps can be undone: Move to trash, a class rename, and a class moved to another package (by dragging its
row). New class, New package and Duplicate are not steps. The tree's **⋯** menu names them ("Undo rename of
Tank"), and so does **Edit ▸ Undo** while the tree has the focus; elsewhere Edit ▸ Undo is the model's own.
Unsaved changes to the shown model are saved before a step runs; a save that fails stops it. A class that
comes back goes into its package's ``package.order`` again. Before an undo runs, the disk is checked: when
a class is in the way of a rename or a move, or the file is gone, it says why and changes nothing. A class
whose name was taken while it was in the trash comes back beside the newcomer (see the Trash below); one
no longer in the trash can't come back, and the step goes. The steps last until another folder or hub
opens, the last 50.

**⋯ ▸ Trash (n)…** lists what went to the trash, newest first, with where it was, when and which app:
Restore puts it back (beside a newcomer that took its name, as "Tank (restored).mo", which stays out of
``package.order`` until you rename it); Delete forever and Empty trash ask first. In a folder the trash is
``.articula/trash/``, kept 30 days; in a hub it is the hub's own, ``.malachite/trash/``, shared with
Malachite and Julix and kept as long as the hub says. What is older goes when the folder opens. An example
opened in place has none.

Open and save
-------------

The File menu is the same in every Paperboat app: New model · Open file… (:kbd:`Ctrl O`) · Open folder…
(:kbd:`Ctrl Shift O`) · Open recent · Connect to a hub… · Save (:kbd:`Ctrl S`) · Save as…
(:kbd:`Ctrl Shift S`) · Close file (:kbd:`Ctrl W`) · Close folder · Settings… (:kbd:`Ctrl ,`).

**The hub decides the picker.** Outside a hub, Open file… asks: a local file (your system's file
dialog) or Connect to a hub…; without Malachite it goes straight to the local file. Inside a hub, Open
and Save as are Articula's own picker over the hub: only the ``.mo`` files and the folders holding them
(**All files** shows the rest), with when each changed and its size. A model from outside the workspace
switches the workspace to its folder, or to its hub; the models of the old one close. Save as writes
the model to the new file and goes on with it there; a name that is taken asks first (the hub's picker
turns Save into **Replace**, the system's dialog asks in its own words).

The workspace menu (the folder or hub in the bar) opens another folder, connects to a hub, shows the
folder in your file manager, and closes it (back to Start). In a hub it switches hubs, makes a **New
hub…**, opens the hub in Malachite (from 0.5.1 this window morphs into Malachite, or opens a new window, as Settings › General › Other apps › Open other apps' files says (Morph in this window, or New window), as Switch app… does), or leaves it: **Use a local folder instead…** or **Close hub**.
Closing a model, a folder or a hub with unsaved changes asks first: Save, Don't save, or Cancel.
Inside a hub no Git shows; Malachite keeps the history.

Open recent, and the Start page, list the folders and hubs every Paperboat app opened and the models
Articula opened, newest first (``recent.json`` in Paperboat's folder, ``~/.local/share/paperboat``).

In a browser the page gets no real paths: Open folder… and the local file take a typed path, Save as…
downloads the model, and a ``.mo`` dropped on the Start page is copied into Articula's own folder. In a
Paperboat window (``paperboat app open articula``) they are your system's dialogs.

**What the server reads and writes.** A save writes inside the workspace only: Save, a save of the
Text view, and Save as into the workspace. Save as may go outside the workspace only when the path came
from the system's Save dialog of a Paperboat window, it ends in ``.mo``, it isn't inside a loaded library
(the MSL) or Paperboat's own folder or install, and it isn't a symlink pointing elsewhere. After it, the
workspace switches to that folder, as on open. A file is read from the workspace, or from a loaded
library, read-only (a stopped run's line in the MSL opens there). Nothing else is reached: not ``..``,
not an absolute path outside those, not a symlink out of them. The shell hands the page only the picked
path, no token for it, so the server can't tell the dialog's path from a typed one; it holds the other
limits for every Save as.

Model › New class… (:kbd:`Ctrl Shift N`) opens the New Class sheet: name, kind, package, an optional
base class and a live skeleton. It writes the ``.mo`` and appends ``package.order`` when the class
lands in a package.

Screenshots
-----------

From 0.5.1. **View › Screenshot and annotate…** (:kbd:`Alt S`, :kbd:`Option S` on a Mac, or
:kbd:`Ctrl K`) takes a screenshot of the window, a panel or a region, light, dark or both, to mark up in the annotate
window, then **Copy** (:kbd:`Ctrl C`) or **Save…** (:kbd:`Ctrl S`). **View** also has **Screenshot the window to the
clipboard** and **Retake the last screenshot**. In a browser, it asks to share the tab at each capture; in a Paperboat
window opened from the Launcher it doesn't. In Articula:

- **Save…** writes into ``screenshots/`` in the open folder or hub: ``<name>-light.webp``, ``<name>-dark.webp`` (or
  ``.png``) and ``<name>.scene.toml``, the scene Shots reads (``shots run``) to take it again. A name that is there
  already is replaced.
- **Save…** is greyed with no folder or hub open (the Start page), and in an example, which is read-only; **Copy**
  still works.
- **With the Helix keys** (Settings › Editor › Keys), :kbd:`Alt S` in the Text view is Helix's own: use
  :kbd:`Ctrl K` there.

The capture dialog, the tools and their keys, Retake and the scene file are the same in every Paperboat app:
`Take and annotate a screenshot <https://paperboatlab.org/paperboat/dev/user/screenshots.html>`_ in Paperboat's user
manual.

The stage
---------

The stage shows the model as a **diagram** (the canvas), as **text** (its ``.mo``) or, for a
``Modelica.Mechanics.MultiBody`` model that has been simulated, in **3d**: its shapes played back
against the run's time. Try :kbd:`Ctrl K`, **Open example: 05 Double pendulum**.

On the canvas, :kbd:`/` opens quick add, the same floating search as :kbd:`Ctrl K`, over the class
library: type a part's name (a long package path ends in "…"), then :kbd:`Enter` places it in the middle of the diagram. With a wire
selected, it splices the part into that wire, and the line under the list shows the connections it will
make, or, in red, why that part can't go there.

**Turning and flipping parts** (wires from 0.5.1). Select a part and press :kbd:`R` to turn it a quarter
clockwise, :kbd:`Shift R` a quarter the other way, :kbd:`F` to flip it left to right and :kbd:`Shift F` top to
bottom. A turned or flipped part's wires follow its ports, so they leave the side the port is on, and its
labels stay upright. Wires are routed together, round the parts in their way and off each other: they square
up between the ports, and a wire you have bent keeps its bends. The router doesn't minimise crossings, so two
wires may still cross. The ``.mo`` stores a turn as ``rotation`` and a flip as a right-to-left extent; a part
stored with a top-to-bottom extent is read as the same drawing, and written in the other form once you move it.
Reading never changes the file.

**Undo in the text.** Each file's text keeps its own undo (:kbd:`Ctrl Z`, :kbd:`Ctrl Shift Z`), its cursor
and where it was scrolled while another model shows, for as long as the window is open. A class renamed or
moved keeps them. A file that differs on disk when you come back to it shows as it is on disk, and that change
is one step: :kbd:`Ctrl Z` goes back to the text before it. So a change another app made can be undone,
and text you typed and didn't save is not lost: :kbd:`Ctrl Z` brings it back. A file moved to the trash
starts afresh, also when it comes back. The canvas's own undo still starts afresh with each model (`articula#214
<https://github.com/paperboatlab/articula/issues/214>`_).

Checking a model
----------------

The run notch counts equations and unknowns as you edit: at rest it says **balanced**, or how many errors
there are (an unbalanced model, a flow connector left unconnected). Open, it shows the balance, or the
unconnected connector with its **Fix** (a Ground, a Fixed: two or more are in a list behind their key).
**Model › Check** runs ``checkModel`` and shows its messages as cards in the Console's **Messages**
tab; **Show the flat model** (Model menu or Ctrl K; no key) opens ``instantiateModel`` in the source card. The Console's **Log** tab
streams omc's own log as it works; **Copy all** copies the tab shown.

Simulating
----------

**Simulate** (:kbd:`Ctrl R`) runs the model in omc. Its setup is in the run notch at the foot of the
model's card, which opens on hover, on its key or on :kbd:`Ctrl .`: **Simulate** (**Stop** while it runs), the
model (the current tab's, or another open one when more than one is open), the stop time and the solver's key.
In a narrow window the open notch leaves out what it can spare, the least needed first (the solver's key, then
the keys' words, then the stop time), and keeps whatever still fits; **Simulate** and **⋯** always stay.
The solver's key (or **Model › Simulation setup…**) opens **Simulation setup**. **General** holds the solver
(method, tolerance, intervals, start). **Output** holds the result's format (mat keeps the parameters; csv doesn't),
a variable filter, protected variables, an equidistant grid and values at events. **Simulation flags** holds the
initialization, the log streams (``-lv``), overrides for every run and any other flag. **Keep in the
model** is on from the start: Done writes what changed into the model as ``experiment(…)`` and
``__OpenModelica_simulationFlags(…)``, as OMEdit does, and they are read back when the model opens. Turned off
(and always for an example), the setup is kept per model in this browser. A top-level input gets a stimulus
(constant, step, ramp, sine). The **variables browser** lists every result variable grouped by its
component, with its final value, and a filter; a check plots it, and the plot keeps the checked
variables per model. **Cancel** stops the build or the run.

After a run the model's parameters head the variables browser. Open one, type a value and press
:kbd:`Enter`: it is changed for the next run only, its old value struck through, and the run notch says
**Re-simulate · 1 changed**. **Re-simulate** runs the model omc built again with the new values
(``-override``), without compiling it again, and the plot keeps the run before, dashed. **Simulate**
builds it again, with the changes. **Revert** drops them, and **Keep in model** on a parameter writes its
value into the model.

The plots are tabs above the plot: **+** adds one, and **×** closes the one shown. Each is a **time** plot of the
variables checked below, or an **x–y** plot of two of them (check x, then y; a third check replaces y). Back to
**time**, it plots all the variables it had before.
Every run of the model is kept, the last six, each as a chip under the plot: a chip shows or hides
that run in every plot. A new run shows with the run before when their overrides differ. **CSV**
downloads what the plot shows, a time (or x) column and its variables per run. The plots are kept per model.

When a model builds but its run stops (an ``assert``, an initialization with no solution), a card
says so under the run row: **Simulation stopped at t = 0.6 s**, the assert's own words, and its
line as a link. **Plot h to 0.6 s** plots the variables of the assert's condition up to the stop,
**Open line 7** shows it in the Text view, and **Show the log** unfolds omc's log. The card is in
the Console's Messages tab too, and the run notch says **Stopped at 0.6 s** until the next run.
