# Work in a shared hub

Several people can work on the same models at the same time. One of them, the host, shares a hub from their computer. The others, the guests, open it in a browser and see each other's changes as they are typed or drawn.

The Paperboat guide shows how to [share a hub](pb:paperboat/guides/hubs/share) and how to sign in. This page is about what you do in Articula then.

> [!note] Picture: articula-work-in-a-shared-hub-text
> **Shows:** a model that two people edit, with both carets.
> **State:** the hub `Furuta Lab` shared; two guests, Ada and Tomas, have the same model open in the **Text** view, each in a browser; seen by Tomas (the window of the host shows no carets).
> **Crop:** the Text view.
> **Alt:** The text of a model with the caret of another person and their name.
> **Caption:** Tomas sees where Ada types.

## Write and draw together

Open a model as you would in a folder of your own. In the **Text** view you see where the other guests type, what they have selected, their pointers and their names. In the **Diagram** view you see each step as soon as it is done: a part that Ada moves stands in its new place when Ada lets it go. Nobody locks a file and nothing has to be merged, because a model has one text that everyone changes.

**Files** is the same for everyone too: a class that somebody adds, renames or removes comes and goes at once. When it is the one you have open, a line above the diagram says so, for example *Ada moved Sense.mo to the trash.*

A guest edits a model with the same tools as on their own computer: they place and wire parts, set values, put text on the diagram, draw the icon, and import parameters and data. Each change is saved as it is made. Only a drawing in the **Icon** view waits until you press **Save**.

{kbd}`Ctrl Z` takes back your own steps. If Ada sets the area of the tank while you move a wire, undo moves the wire back, and Ada's value stays.

When the connection breaks, a line says *No connection · You can keep typing*. What you type meanwhile goes to the others when it is back. The same line comes when the host stops sharing.

## Take part as the host

The host goes on working in their own Articula window, which saves when the host saves. The guests see the host's changes from then on. What a guest changes appears in the host's window a few seconds later.

While the host has changes that aren't saved, nothing moves there, and the next save puts both together. Only when both changed the same thing, for example the place of one part, Articula asks the host which one stays.

Text is different: when a guest changes a model in which the host is typing, Articula asks the host at once which of the two texts stays. A host who wants to type together with the guests opens the address of the shared hub in a browser too, and signs in with the code like everyone else.

## Check and run

Everyone can check a model and read its flat model. A run is different: a Modelica model can bring code of its own, and it would run on the computer of the host. So guests can run models only if the host has allowed it when sharing the hub, with the option `--run-code`.

One model runs at a time, and everyone who has it open takes part. The notch says whose run it is, and the curves appear in everybody's plots. From the second run on, chips under the plot tell the runs apart, for example *run 3 · Ada*. You can stop the run of somebody else, but Articula asks you first: *Ada is simulating Tank. Stop it?*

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
| *Access ended. Copy what you need, then sign in again.* | A sign-in lasts a week, and no longer than the host shares the hub. Copy what you typed last, load the page again and sign in. |
| A file can't be changed | It belongs to a package of the hub, and only the host changes those. |
| A library is missing | The host installs it, on their computer. |
| *Nothing changed: the text has an error* | Somebody is in the middle of a line in the **Text** view. Draw again when the line is finished. |
| *An element with name step1 is already declared in this scope.* | Two people added the same kind of part at the same moment. Give the second one another name in the **Text** view. On the diagram it then lies on the first, so drag it away. |

## See also

- **Topics:** [[guides/organise/open-and-save|Open and save models]], [[guides/run/simulate|Simulate a model]]
- **Concepts:** [[concepts/workspaces|Folders and hubs]]
- **Paperboat:** [Share a hub](pb:paperboat/guides/hubs/share)
