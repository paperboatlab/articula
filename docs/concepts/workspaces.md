# Folders and hubs

Articula works in one place at a time: a folder of yours, or a hub. The models there are listed in **Files**, and what you make from them goes into the same place. This page explains the difference between the two, and which one to use.

## A folder

Any folder will do. Articula reads the `.mo` files in it and in its subfolders, and leaves everything else alone. If the folder is under Git, Files marks what changed since the last commit.

A folder is right for a model that stands alone, for a repository that you share with colleagues who use other programs, and for trying things.

## A hub

A hub is a folder with a small extra folder inside, `.paperboat`, that makes it the common place of a project. All Paperboat apps open it: the notes in Malachite, the scripts in Julix, the flows in Simplicial and the models in Articula lie side by side and link to each other. You make one in Malachite or in the Launcher.

Use a hub when a model is part of something larger: a controller is designed for it, a report shows its curves, or somebody works on it with you.

## What differs

| | Folder | Hub |
| --- | --- | --- |
| Earlier versions | Git, if you use it | Malachite keeps them while it has the hub open |
| Deleted models | Stay for 30 days in the trash of the folder, `.articula/trash` | Stay for as long as you like in one trash for all apps, `.paperboat/trash` |
| Exports | Go anywhere on the computer | Stay inside the hub |
| Other people | Send the files | [[guides/share/work-in-a-shared-hub\|Work in it together]], in a browser |
| Packages | Installed for you, on this computer | The hub can bring its own |

The models are the same files in both. You can open a hub's folder with any other program, and nothing about a model has to change when its folder becomes a hub.

## What a folder means for a model

OpenModelica sees the open folder and your libraries, and nothing else on the computer. When you open a model from elsewhere, Articula changes to its folder.

Inside the folder, models find each other. When a model `Filling` has a part of the class `Tank`, Articula looks for the file that declares `Tank`, in the subfolders too, and loads it with the model. If two files declare a `Tank`, the one beside `Filling` counts. Classes that belong together can also go into [[guides/write/make-a-class#put-classes-into-a-package|one package]], which is always read as a whole and gives them a common name.

A class that you use in several projects belongs in a library: [[guides/organise/make-a-package|Make a package]].

Without a folder, a new model goes into `paperboat/articula` in your documents folder. The environment variable `ARTICULA_WORKSPACE` names another place.

## See also

- **Topics:** [[guides/organise/open-and-save|Open and save models]], [[guides/organise/manage-files|Manage files]]
- **Paperboat:** [Hubs](pb:paperboat/concepts/hubs)
