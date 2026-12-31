# Work in a shared hub

Several people can work on the same models at the same time. One of them, the host, shares a hub from their computer or from a server that stays on. The others, the guests, open it in a browser, or in a window of their own, and see each other's changes as they are typed or drawn.

The Paperboat guide shows how to [share a hub](pb:paperboat/guides/hubs/share) for a while, how to [share one from a server](pb:paperboat/guides/hubs/share-from-a-server), how to [invite people](pb:paperboat/guides/hubs/invite) and how a guest [joins with a link](pb:paperboat/guides/hubs/join). This page is about what you do in Articula then.

![The text of a model with the caret of another person and their name.](../../shots/articula-work-in-a-shared-hub-text-light.webp)

*Tomas sees where Mei types.*

## Write and draw together

Open a model as you would in a folder of your own. In the **Text** view you see where the other guests type, what they have selected, their pointers and their names. In the **Diagram** view you see each step as soon as it is done: a part that Mei moves stands in its new place when Mei lets it go. Nobody locks a file and nothing has to be merged, because a model has one text that everyone changes.

**Files** is the same for everyone too: a class that somebody adds, renames or removes comes and goes at once. When it is the one you have open, a line above the diagram says so, for example *Mei moved Sense.mo to the trash*, and **Restore** brings it back.

A guest edits a model with the same tools as on their own computer: they place and wire parts, set values, put text on the diagram, draw the icon, and import parameters and data. In **3D** they see the shapes that are files in the hub or in an installed library. Each change is saved as it is made. Only a drawing in the **Icon** view waits until you press **Save**.

{kbd}`Ctrl Z` takes back your own steps. If Mei sets the area of the tank while you move a wire, undo moves the wire back, and Mei's value stays.

When the connection breaks, a line says *No connection · You can keep typing*. What you type meanwhile goes to the others when it is back. The same line comes when the host stops sharing.

## See who else is there

At the right of the bar stands a disc with an initial for each other person who has the hub open in a browser (1). Their list says which file each one has open, and the same disc stands beside that file in **Files** (2). On a diagram that you both have open, you see the other person's pointer with their name (3), and an outline round what they have picked (4).

![A diagram with the pointer of another person, their name and an outline round one part.](../../shots/articula-work-in-a-shared-hub-diagram-light.webp)

*Tomas sees what Mei has picked, and where Mei points.*

## Take part as the host

The host goes on working in their own Articula window, which saves when the host saves. The guests see the host's changes from then on. What a guest changes appears in the host's window a few seconds later.

While the host has changes that aren't saved, nothing moves there, and the next save puts both together. This holds for the text as well: what the host types and what a guest changes in other lines are both kept. Only when both changed the same thing, such as the same line or the place of one part, Articula asks the host: *Load from disk drops yours. Keep mine keeps yours where both changed, and their other changes stay.*

The pointers, carets and discs of others show in a browser, not in the host's own window. A host who wants to see them opens the address of the shared hub in a browser and signs in with the code, like everyone else.

## Check and run

Everyone can check a model and read its flat model. A run is different: a Modelica model can bring code of its own, and it would run on the computer that shares the hub. So a guest runs models only if the host lets that person run code. In a hub that people join by invitation, the host says it [for each person](pb:paperboat/guides/hubs/invite#what-a-guest-may-do), also while they are in. In a hub shared with a developer code, the host says it for everyone [when sharing it](pb:paperboat/guides/hubs/share#let-guests-run-code).

One model runs at a time, and everyone who has it open takes part. The notch says whose run it is. A card for it appears in everybody's **Simulate** panel with the person's name, and nothing opens over what you are doing: press the card to see the curves. If you may run code, you can also stop the run of somebody else, but Articula asks you first: *Mei is simulating Tank. Stop it?* What was calculated until then stays.

## Who can do what

| | Guest | Guest who may run code | Host |
| --- | --- | --- | --- |
| Write and draw, keep a simulation setup in the model | yes | yes | yes |
| Make, rename and delete classes | yes | yes | yes |
| Check a model, read its flat model | yes | yes | yes |
| Copy an example into the hub, import parameters, a data table or a linear model | yes | yes | yes |
| Choose the settings and pins of a station in the export dialog | yes | yes | yes |
| Run a model, pin or delete a run, export, see the C++ | no | yes | yes |
| Install libraries, make a package | no | no | yes |
| Try a model as a station in Simplicial | no | no | yes |
| Open another folder or hub | no | no | yes |

What you can't do is grey and says why, or says so when you press it. Your settings, such as the theme and the keys of the editor, stay in your own browser.

## Troubleshooting

| Problem | Cause and fix |
| --- | --- |
| *The host hasn't let you run code in this hub. Ask the host to allow it.* | The host gives you the right [under **People**](pb:paperboat/guides/hubs/invite#what-a-guest-may-do), or shares the hub again with [running code](pb:paperboat/guides/hubs/share#let-guests-run-code). |
| *Access ended. Copy what you need, then sign in again.* | Your sign-in has ended: with a developer code it lasts a week, and no longer than the host shares the hub. Sign in again in another tab. When you come back to this one, the text goes on with what you typed. |
| *The hub is joining again* when you press {kbd}`Ctrl S` | The connection broke and is coming back. Wait a moment, and save again. |
| A file can't be changed | It belongs to a package of the hub, and only the host changes those. |
| A library is missing | The host installs it, on their computer. |
| *Nothing changed: the text has an error* | Somebody is in the middle of a line in the **Text** view. Draw again when the line is finished. |

## See also

- **Topics:** [[guides/organise/open-and-save|Open and save models]], [[guides/run/simulate|Simulate a model]]
- **Concepts:** [[concepts/workspaces|Folders and hubs]]
- **Paperboat:** [Share a hub](pb:paperboat/guides/hubs/share), [Share a hub from a server](pb:paperboat/guides/hubs/share-from-a-server), [Invite people](pb:paperboat/guides/hubs/invite), [Join a hub with a link](pb:paperboat/guides/hubs/join)
