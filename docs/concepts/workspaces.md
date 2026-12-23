# Folders and hubs

Articula works in one folder or one hub at a time. A hub is a folder that the Paperboat apps share and version.

## Why

The apps need to know where to read and write. `omc` sees only the place you opened.

## In practice

- Started on a folder or a `.mo` file, Articula opens there. Otherwise it shows the **Start** page.
- A new model without a folder goes to `~/Documents/paperboat/articula`. `ARTICULA_WORKSPACE` changes it.
- In a hub, saves and exports stay inside the hub, so they keep their history. In a folder, an export may go anywhere.
- A hub keeps its settings and trash in `.paperboat/`. A folder keeps its trash in `.articula/`.
- The history of a hub is kept by Malachite. Inside a hub, no Git marks show.

## See also

- [Hubs (Paperboat)](pb:paperboat/concepts/hubs)
- [[guides/organise/open-and-save|Open and save]]
