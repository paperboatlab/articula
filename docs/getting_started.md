---
help: ["articula.page.start#the-workspace", "articula.panel.example-banner#your-first-model", "articula.dialog.search#your-first-model", "articula.dialog.copy-example#your-first-model", "articula.dialog.example-offer#your-first-model", "articula.dialog.msl-offer", "articula.dialog.server-gone"]
---

# Getting started

Install and open it with the Paperboat CLI (or the Launcher's Apps page). Installing pulls the `omc` runtime too.

```sh
paperboat app install articula
paperboat app open articula [<folder>]      # http://127.0.0.1:30472
paperboat app stop articula
```

The Modelica Standard Library is one of your packages, installed once for every folder, from Paperboat's index:

```sh
paperboat package install modelica-standard-library
```

(or {menu}`Model > Libraries…` in Articula, or the Launcher's {menu}`Runtimes > omc > Packages`).

Articula's **Libraries** panel lists and installs yours, the same packages: what it installs is there in every workspace, and `paperboat addon list` shows it.

From 0.5.1, on its first run Articula offers the index's package `modelica-standard-library`, at the version the index pins:

- With no Modelica Standard Library, **Install the Modelica Standard Library?** shows what the package adds; **Install** installs it as every install does (its toast, the Launcher's Packages page).
- With a Modelica of your own in its way (Articula 0.3.0 added 4.1.0 for you), **Use the index's Modelica Standard Library?** names yours and the version the package pins. **Replace** runs `paperboat package install modelica-standard-library --replace`, which puts the package's version in place of yours; if that install fails, yours is put back.

**Not now** and **Keep mine** (or {kbd}`Esc`) are kept (`articula/msl-offer.txt` in Paperboat's home): you aren't asked again, and a first model doesn't install the library behind your back. The Libraries panel and a model's needs line still offer it. Otherwise a first model with no Modelica Standard Library installs the index's package for you (with a Paperboat whose indexes have no such package, the library itself, `paperboat package add omc Modelica@4.1.0+maint.om`). A workspace that had libraries of its own from before keeps them (they still load first there); Articula installs the newest version of each for you once, in the background, and removes nothing. One that can't be installed is noted (`articula/libraries-not-moved.txt` in Paperboat's home) and not tried again.

A model whose `uses()` names a library you don't have says so in a line at the top of its stage, with the install that fits; the model opens either way. Your own models can become a package of yours: choose them in **Files** and right-click, **Make a package from these…** (see The workbench).

## Your first model

- Open a `.mo` from **Files**, or {menu}`Model > New class…` ({kbd}`Ctrl Shift N`). A click shows it in an italic preview tab that the next click replaces; a double click, or an edit, keeps it (see The workbench).
- Drag parts from **Library** onto the diagram and wire their ports; the text follows every edit.
- The bar under the diagram counts equations and unknowns; **Check** ({kbd}`Ctrl Shift C`) asks omc.
- **Simulate** ({kbd}`Ctrl R`) runs the model; check variables in the browser to plot them.
- {kbd}`Ctrl Z` undoes in the diagram or the text. In **Files** it undoes the last Move to trash, class rename or move; a class moved to the trash comes back from there too (see The workbench).

Select a part and press {kbd}`F1` to read its class's documentation. On a panel or a dialog (the Files card, the run notch, Settings, an Ask dialog…), from 0.5.1, {kbd}`F1` opens that one's page in these docs, and a toast's **Learn more** opens its message's page. {kbd}`Ctrl K` searches the commands and the workspace's classes. **Focus mode** ({kbd}`Ctrl Shift F`, {menu}`View > Focus mode`) collapses Files, the source and Simulate and the Variables sheet so the model has the window; the same key brings them back as they were. In a narrow window (from 0.3.0) they fold to their slim bars by themselves so the model keeps 420 px (see The workbench).

To start from a working model, type `example` in {kbd}`Ctrl K`: **Open example: \<name\>** lists Paperboat's Modelica examples (`paperboat example list --app articula`) and opens one where it is, in a new window (`paperboat example open <id>`). A line at the top of its stage says it is an example: run it as it is, or **copy it to** the folder you opened it from (or, from the Start page, a folder you pick) to change it. An example is read-only: its diagram, text and files take no edit, and nothing is saved into it. Checking and simulating it write nothing there, and with Paperboat 0.2.0-beta.9 or later a model whose own code writes a file into the example fails with a line saying it is read-only (a relative path lands in omc's work folder instead); an export goes to `~/Documents/paperboat/articula/exports/<example>` unless you give it another path. The copy (`paperboat example copy <id> --to <folder>`) goes into a folder of the example's name there and opens in its own window; it is refused when that folder is there already. An example from GitHub's copy is replaced after a day, so changes made to it there aren't kept. Without the Paperboat CLI the list is empty.

An example that came with a package shows the package's name beside it, in the search and on that line. The examples of packages you don't have yet are listed after the rest, under **Examples in packages to install** (`paperboat example list --app articula --index`, which Paperboat 0.5.0 adds, [paperboat#427](https://github.com/paperboatlab/paperboat/pull/427); with Paperboat 0.4.0 the list ends before them). Opening one says what its package adds and offers **Install and open**: the package installs as any install does, then the example opens.

## The workspace

Articula works in a workspace: a folder on this computer, or a hub (Malachite's, when it is installed). Started on a folder or a `.mo` it opens there (a `.mo` in the folder holding it or its top package); started without one it shows the **Start** page: Open folder… ({kbd}`Ctrl Shift O`), Open file… ({kbd}`Ctrl O`), New model, Connect to a hub…, and what was opened recently. omc sees only the workspace (and the build and library folders paperboatd gives it), so a model from outside switches the workspace to its folder, or to its hub when it lies in one. A new model without a workspace goes to Articula's own folder, `~/Documents/paperboat/articula` (`ARTICULA_WORKSPACE` overrides it).
