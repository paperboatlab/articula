---
help: ["articula.dialog.access-ended#troubleshooting"]
---

# Work in a shared hub

Several people can work on the same models at the same time. One of them, the host, shares a hub from their computer or from a server that stays on. The others, the guests, open it in a browser, or in a window of their own, and see each other's changes as they are typed or drawn.

The Paperboat guide shows how to [share a hub with a developer code](pb:paperboat/guides/hubs/share) for a while, or [with invitation links](pb:paperboat/guides/hubs/share-from-a-server#who-can-reach-the-hub), and how to [invite people](pb:paperboat/guides/hubs/invite). The address of a shared hub opens [the hub's page](pb:paperboat/guides/hubs/join#the-hubs-page), where **Open** on the card of Articula takes a guest into the hub. This page is about what you do in Articula then.

![The text of a model with the caret of another person and their name.](../../shots/articula-work-in-a-shared-hub-text-light.webp)

*Tomas sees where Mei types.*

## Write and draw together

Open a model as you would in a folder of your own. In the **Text** view you see where the other guests type, what they have selected, their pointers and their names. In the **Diagram** view you see each step as soon as it is done: a part that Mei moves stands in its new place when Mei lets it go. Nobody locks a file and nothing has to be merged, because a model has one text that everyone changes.

**Files** is the same for everyone too: a class that somebody adds, renames or removes comes and goes at once. When somebody renames the model you have open, your page goes on with it under the new name. When somebody moves it to the trash, a line above the diagram says so, for example *Mei moved Sense.mo to the trash*, and **Restore** brings it back. You hear of both also when your connection was gone meanwhile.

A guest edits a model with the same tools as on their own computer: they place and wire parts, set values, put text on the diagram, draw the icon, and import parameters and data. In **3D** they see the shapes that are files in the hub or in an installed library. Each change is saved as it is made. Only a drawing in the **Icon** view waits until you press **Save**.

{kbd}`Ctrl Z` takes back your own steps. If Mei sets the area of the tank while you move a wire, undo moves the wire back, and Mei's value stays.

When the connection breaks, a line says *No connection · You can keep typing*. What you type meanwhile goes to the others when it is back. A run goes on, and its result is there when you return. The same line comes when the host stops sharing, and when the computer that shares the hub sleeps or loses its network.

To leave, a guest chooses {menu}`File > Sign out of shared hub`.

## See who else is there

In a browser, a disc at the right of the bar stands for each other person who has the hub open in a browser, with their initial (1). Their list says which file each one has open, and the same disc stands beside that file in **Files** (2). On a diagram that you both have open, you see the other person's pointer with their name (3), and an outline round what they have picked (4).

![A diagram with the pointer of another person, their name and an outline round one part.](../../shots/articula-work-in-a-shared-hub-diagram-light.webp)

*Tomas sees what Mei has picked, and where Mei points.*

## Take part as the host

The host goes on working in their own Articula window, which is live while the hub is shared. What you type and draw there reaches the guests at once, and what they change appears in your window. A change is saved as it is made, so the **Text** view says *saved* without {kbd}`Ctrl S`. Only a drawing in the **Icon** view waits for **Save**, as it does for a guest.

You see where the guests type and point, with their names. They see your caret and pointer with the name of your account on the computer. When you stop sharing, what you typed stays in your files.

Runs stay apart. A run that you start in your own window is yours alone: the guests don't see it, and you don't see theirs. To run a model for everybody, open the address in a browser as well, as they do.

The discs of who is in show in a browser only.

## Check and run

Everyone can check a model and read its flat model. A run is different: a Modelica model can bring code of its own, and it would run on the computer that shares the hub. Running code is a right of its own. With a developer code, every guest has it. With invitation links, the host says [for each person what they may do](pb:paperboat/guides/hubs/invite#what-a-guest-may-do), **Edit** or **Edit and run code**, also while they are in.

At the shared address one model runs at a time, and everyone who has it open there takes part. The notch says whose run it is. A card for it appears in everybody's **Simulate** panel with the person's name, and nothing opens over what you are doing: press the card to see the curves. If you may run code, you can also stop the run of somebody else, but Articula asks you first: *Mei is simulating Tank. Stop it?* What was calculated until then stays. A run also stops when the person who started it signs out, when the host takes them out, or when they may no longer run code.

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
| *The host hasn't let you run code in this hub. Ask the host to allow it.* | The host gives you **Edit and run code** [under **People**](pb:paperboat/guides/hubs/invite#what-a-guest-may-do). |
| *Access ended. Copy what you need, then sign in again.* | Your sign-in has ended: with a developer code it lasts a week, and no longer than the host shares the hub. A window says so too: press **Sign in, in a new tab** there. When you come back to this tab, the text goes on with what you typed. |
| *Taken out of this hub* | The host has removed you, and the window says who. Copy what you need. To come in again, ask for a new link. |
| *The hub is joining again* when you press {kbd}`Ctrl S` | The connection broke and is coming back. Wait a moment, and save again. |
| A file can't be changed | It belongs to a package of the hub, and only the host changes those. |
| A line above a model says that a library *isn't installed. The host has to install it.* | The model uses a library that the computer that shares the hub doesn't have. The host installs it there. |
| *Nothing changed: the text has an error* | Somebody is in the middle of a line in the **Text** view. Draw again when the line is finished. |

## See also

- **Topics:** [[guides/organise/open-and-save|Open and save models]], [[guides/run/simulate|Simulate a model]]
- **Concepts:** [[concepts/workspaces|Folders and hubs]]
- **Paperboat:** [Share a hub](pb:paperboat/guides/hubs/share), [Share a hub from a server](pb:paperboat/guides/hubs/share-from-a-server), [Invite people](pb:paperboat/guides/hubs/invite), [Join a hub with a link](pb:paperboat/guides/hubs/join)
