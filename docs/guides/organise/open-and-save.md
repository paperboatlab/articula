# Open and save models

Articula works in one folder at a time. Open the folder that holds your models, and they are listed in **Files**, ready to look at, change and run. A model can use the others in its folder.

A model is a text file with the ending `.mo`. Its equations, its diagram and its icon are all in that one file, so saving, copying or sending a model means one file.

![The Start page with keys to open a folder or a file, and a list of recent ones.](../../shots/articula-open-and-save-start-light.webp)

*Without a folder, Articula shows its Start page.*

## Open a folder

1. Choose {menu}`File > Open folder…` or press {kbd}`Ctrl Shift O`.
2. Choose the folder.
3. Click a model in **Files**.

The model opens in a tab whose name is in italics. That is a preview: the next model you click takes its place. Double-click the model, or change it, and the tab stays.

A folder that you have opened before is on the start page and under {menu}`File > Open recent`. A hub, the kind of folder that the Paperboat apps share, opens the same way or with {menu}`File > Connect to a hub…`. [[concepts/workspaces|Folders and hubs]] tells which one to use when.

## Open one file

{menu}`File > Open file…` ({kbd}`Ctrl O`) opens a single model. Articula then works in the folder of that file, or in its hub when it is part of one. You can also drop a `.mo` file on the start page. Articula then opens a copy of it, which it puts into `Documents/paperboat/articula`.

## Save

Press {kbd}`Ctrl S`. A dot on the tab shows that a model has changes that aren't in its file yet.

You seldom lose work by forgetting it. Articula also saves the model when you go to another one, and when you change from the diagram to its text. Before it closes a folder or a tab with unsaved changes, it asks.

If you close Articula's window before some of your typing or drawing is saved, it asks *Save changes to Coffee.mo?*, with **Save**, **Don't save** and **Cancel**. For more than one file the title gives their number, and their names stand below it. When a file can't be written, the window stays open and the question says why. When Articula runs in a tab of a browser, the browser shows a warning of its own, which names no file.

When you close the last window on a folder or a hub, Articula ends, with all that it started. If you have unsaved changes and something still runs, one question covers both. An Articula that you started in a terminal goes on until you stop it there. [See and stop what runs](pb:paperboat/guides/launcher/sessions#close-the-last-window) in the Paperboat guide has more.

{menu}`File > Save as…` ({kbd}`Ctrl Shift S`) writes the model under another name and goes on with the new file.

## When another program changes the file

You can edit the same file in OMEdit, in a text editor or in a second window. Articula looks at it every few seconds. When nothing is unsaved, the diagram, the icon and the text show the new version by themselves.

When you have unsaved changes, nothing moves under your hands:

- **On the diagram and the icon**, the next save puts both together. A part that you moved gets its new place in the file as it is by then. Only when both sides changed the same thing, for example the same value, Articula asks which one stays.
- **In the text**, Articula asks at once, because it keeps one of the two texts as a whole.

**Load from disk** takes the file, **Keep mine** writes yours over it, and **Not now** leaves both as they are. To keep both texts, choose **Not now** and copy the lines you typed. Then press {kbd}`Ctrl S`, choose **Load from disk** and put your lines in again.

## When the file goes away

Another window, another person or another program can move the file of your open model to the trash, rename it or delete it. The model then stays on the screen with your changes, and a line above it says *Moved to the trash* or *This file is no longer there*. You can change it again when it has a file:

| Key | What it does |
| --- | --- |
| **Restore** | Brings the file back from the trash |
| **Save as…** | Writes the model into another file. {kbd}`Ctrl S` does the same now |
| **Download copy** | Puts a copy into your downloads |

When the file comes back by itself, the line goes, and you work on where you were.

## Tips

- One model always stays open. Closing the last tab with {kbd}`Ctrl W` keeps it, and {menu}`File > Close folder` closes everything.
- Without a folder, a new model goes into `Documents/paperboat/articula` too.
- In a browser instead of a Paperboat window, you type the path of a folder or file, and **Save as…** downloads the model.

## Troubleshooting

| Problem | Cause and fix |
| --- | --- |
| A save is refused | The message says why. Most often the file is read-only, or it belongs to an example: [[guides/organise/open-examples\|copy the example]] first. |
| A model opens as text, and its diagram is empty | There is a mistake in the text, and the diagram names the line. [[guides/write/edit-as-text#open-a-file-with-a-mistake\|Correct it]] in the **Text** view, and the parts are there. |
| A model opens, but its parts are missing | It uses a library that you don't have. The line above the model installs it: [[guides/organise/manage-libraries#get-what-a-model-needs\|Get what a model needs]]. |

## See also

- **Topics:** [[guides/organise/manage-files|Manage files]], [[guides/organise/open-examples|Open an example]]
- **Concepts:** [[concepts/workspaces|Folders and hubs]]
- **Reference:** [[reference/formats|File formats]]
