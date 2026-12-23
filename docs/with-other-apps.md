# Work with other apps

What Articula takes from and gives to the other Paperboat apps. All of them share folders, hubs and libraries: [Hubs (Paperboat)](pb:paperboat/concepts/hubs).

> [!note] Picture: articula-with-other-apps-preview
> **Shows:** a file of another app in the preview window.
> **State:** a folder with a model and the results `run.csv` of a run; `run.csv` clicked in **Files**.
> **Crop:** the preview window over the model.
> **Alt:** A window over a diagram with the plot of a results file, and a key that opens it in its app.
> **Caption:** A file of another app opens in a preview first.

## Paperboat and the Launcher

Paperboat installs Articula, runs OpenModelica as its `omc` runtime and keeps the libraries. The OpenModelica key opens the Launcher's runtimes ({menu}`Model > Manage runtimes…`). See [Manage runtimes](pb:paperboat/guides/launcher/runtimes).

## Simplicial

Articula gives Simplicial stations: **Export station…** writes a `.pst` for a flow, and **Start in Simplicial** runs it on its starter flow. A model's parameters are properties of the station's object. See [[guides/share/export-a-station|Export a station]] and [Simplicial's guide](pb:simplicial).

## Julix

Articula gives Julix linear models as Julia files, FMUs, and station files that Julix runs through JulixBase.jl. Julix gives a state-feedback gain or matrices as a `.toml`, which Articula imports as a block ([[guides/share/import-data|Import]]). See [Julix's guide](pb:julix).

## Malachite

A hub is shared with Malachite: Malachite keeps its history and settings, and shows the same `.mo` files. A hub's trash is one for all apps. See [Malachite's guide](pb:malachite).

## Cell integration

A `.mo` file in a hub is shown by the other apps as their settings say, in a preview or straight in Articula ({menu}`Settings > General > Other apps`). Articula itself shows other files of the folder the same way. For live cells in notes, see [Run cells (Malachite)](pb:malachite/guides/run/run-cells).

## See also

- [[concepts/workspaces|Folders and hubs]]
