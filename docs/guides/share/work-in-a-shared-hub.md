# Work in a shared hub

Several people can work on the same models at the same time. One of them, the host, shares a hub from their computer. The others, the guests, open it in a browser and see each other's changes as they are typed or drawn.

The Paperboat guide shows how to [share a hub](pb:paperboat/guides/hubs/share) and how to sign in. This page is about what you do in Articula then.

> [!note] Picture: articula-work-in-a-shared-hub-text
> **Shows:** a model that two people edit, with both carets.
> **State:** the hub `Furuta Lab` shared; Mei and Ada have the same model open in the **Text** view; seen by Mei.
> **Crop:** the Text view.
> **Alt:** The text of a model with the caret of another person and their name.
> **Caption:** Mei sees where Ada types.

## Write and draw together

Open a model as you would in a folder of your own. In the **Text** view you see where the others type, what they have selected, and their names. In the **Diagram** view you see their pointers and the parts as they move them. Nobody locks a file and nothing has to be merged, because a model has one text that everyone changes.

**Files** is the same for everyone too: a class that somebody adds, renames or removes comes and goes at once. When it is the one you have open, a line above the diagram says so, for example *Ada moved Sense.mo to the trash.*

A guest edits a model with the same tools as on their own computer: they place and wire parts, set values, put text on the diagram, draw the icon, and import parameters and data. Each change is saved as it is made. Only a drawing in the **Icon** view waits until you press **Save**.

{kbd}`Ctrl Z` takes back your own steps. If Ada sets the area of the tank while you move a wire, undo moves the wire back, and Ada's value stays.

When the connection breaks, a line says *No connection · You can keep typing*. What you type meanwhile goes to the others when it is back.

## Take part as the host

The host goes on working in their own Articula window, which saves when the host saves. The guests see the host's changes from then on. What a guest changes appears on the host's diagram about two seconds later.

When both changed the same file, the host's next save keeps both changes. Only when they changed the same thing, for example the same value, Articula asks the host which one stays.

## Check and run

Everyone can check a model and read its flat model. A run is different: a Modelica model can bring code of its own, and it would run on the computer of the host. So guests can run models only if the host has allowed it when sharing the hub, with the option `--run-code`.

One model runs at a time, and everyone who has it open takes part. The notch says whose run it is, and the curves appear in everybody's plots, with a chip such as *run 3 · Ada*. You can stop the run of somebody else, but Articula asks you first.

## Who can do what

| | Guest | Guest with `--run-code` | Host |
| --- | --- | --- | --- |
| Write and draw, keep a simulation setup in the model | yes | yes | yes |
| Make, rename and delete classes | yes | yes | yes |
| Check a model, read its flat model | yes | yes | yes |
| Copy an example into the hub, import parameters, a data table or a linear model | yes | yes | yes |
| Run a model, export, see the C++ | no | yes | yes |
| Install libraries, make a package | no | no | yes |
| Try a model as a station in Simplicial | no | no | yes |
| Open another folder or hub | no | no | yes |

What you can't do is grey and says why. Your settings, such as the theme and the keys of the editor, stay in your own browser.

## Troubleshooting

| Problem | Cause and fix |
| --- | --- |
| *Running code needs host permission.* | Ask the host to share the hub with `--run-code`. |
| *Access ended. Copy what you need, then sign in again.* | The host stopped sharing, or your sign-in has run out. |
| A file can't be changed | It belongs to a package of the hub, and only the host changes those. |
| A library is missing | The host installs it, on their computer. |
| *Nothing changed: the text has an error* | Somebody is in the middle of a line in the **Text** view. Draw again when the line is finished. |

## See also

- **Topics:** [[guides/organise/open-and-save|Open and save models]], [[guides/run/simulate|Simulate a model]]
- **Concepts:** [[concepts/workspaces|Folders and hubs]]
- **Paperboat:** [Share a hub](pb:paperboat/guides/hubs/share)
