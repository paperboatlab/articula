# Open and save models

Articula works in one folder at a time. Open the folder that holds your models, and they are listed in **Files**, ready to look at, change and use in each other.

A model is a text file with the ending `.mo`. Its equations, its diagram and its icon are all in that one file, so saving, copying or sending a model means one file.

> [!note] Picture: articula-open-and-save-start
> **Shows:** the Start page with recent folders.
> **State:** no folder open; recent: the hub `Furuta Lab`, the folders `motor`, `tank-loop` and `pendulum`.
> **Crop:** whole window.
> **Alt:** The Start page with keys to open a folder or a file, and a list of recent ones.
> **Caption:** Without a folder, Articula shows its Start page.

## Open a folder

1. Choose {menu}`File > Open folder…` or press {kbd}`Ctrl Shift O`.
2. Choose the folder.
3. Click a model in **Files**.

The model opens in a tab whose name is in italics. That is a preview: the next model you click takes its place. Double-click the model, or change it, and the tab stays.

A folder that you have opened before is on the start page and under {menu}`File > Open recent`. A hub, the kind of folder that the Paperboat apps share, opens the same way or with {menu}`File > Connect to a hub…`. [[concepts/workspaces|Folders and hubs]] tells which one to use when.

## Open one file

{menu}`File > Open file…` ({kbd}`Ctrl O`) opens a single model. Articula then works in the folder of that file, or in its hub when it is part of one. You can also drop a `.mo` file or a folder on the start page.

## Save

Press {kbd}`Ctrl S`. A dot on the tab shows that a model has changes that aren't in its file yet.

You seldom lose work by forgetting it. Articula also saves the model when you go to another one, and when you change from the diagram to its text. Before it closes a folder or a tab with unsaved changes, it asks.

{menu}`File > Save as…` ({kbd}`Ctrl Shift S`) writes the model under another name and goes on with the new file.

## When the file changed meanwhile

You can edit the same file in OMEdit, in a text editor or on another computer. When you then save in Articula, it notices and asks which text stays: **Load from disk** takes the one in the file, **Keep mine** writes yours over it. **Not now** leaves both as they are.

## Tips

- One model always stays open. Closing the last tab with {kbd}`Ctrl W` keeps it, and {menu}`File > Close folder` closes everything.
- Without a folder, a new model goes into `paperboat/articula` in your documents folder.
- In a browser instead of a Paperboat window, you type the path of a folder or file, and **Save as…** downloads the model.

## Troubleshooting

| Problem | Cause and fix |
| --- | --- |
| A save is refused | The message says why. Most often the file is read-only, or it belongs to an example: [[guides/organise/open-examples\|copy the example]] first. |
| A model opens, but its parts are missing | It uses a library that you don't have. [[guides/organise/manage-libraries\|Install Modelica libraries]] shows how to get it. |

## See also

- **Topics:** [[guides/organise/manage-files|Manage files]], [[guides/organise/open-examples|Open an example]]
- **Concepts:** [[concepts/workspaces|Folders and hubs]]
- **Reference:** [[reference/formats|File formats]]
