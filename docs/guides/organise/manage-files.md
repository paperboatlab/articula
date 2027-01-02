# Manage files

Rename, copy, move and delete models in **Files**, bring files in from outside, and take any of it back.

Files lists the classes of your folder or hub: packages with their classes inside, in the order the package gives them, and other files below. The letter in front of a class tells its kind, for example **M** for a model and **C** for a connector. {kbd}`Ctrl B` shows and hides the panel. To see the classes alone, without notes, tables and pictures, open the menu **⋮** at the head of Files and choose **Modelica files only**. A small label under the head reminds you of it, and its key brings the other files back.

A model in a subfolder that is no package stands among the other files, with its ending, such as `Tank.mo`. It opens with a click and has the same menu.

What another program writes into the folder shows up by itself after a few seconds, and what it deletes goes.

## Rename, duplicate and move

Right-click a class to open its menu.

| To | Do this |
| --- | --- |
| Give it another name | **Rename…**. The file and the class inside it get the name together, and the models that use the class are changed with it. |
| Make a copy | **Duplicate…**, then type a name for the copy. Two classes in one folder can't share a name. |
| Put it into a package | Drag its row onto the package. |
| Take its path | **Copy path** |

For several classes at once, choose them with {kbd}`Ctrl` click or {kbd}`Shift` click.

Before you confirm a new name, the dialog lists the models that use the class, under *Renamed along in the models that use it:*. A model that Articula can't change stands under the reason, for example *Not changed, because the file is read-only:*, and keeps the old name. Change it in its text. Afterwards a message says what was renamed, as in *Renamed Pump to Impeller, also in CoolingLoop, Plant and Tests*, and one **Undo** takes all of it back. A package can't be renamed here.

In a folder under Git, a letter at the end of a row marks a class that changed since the last commit (**M**) or that Git doesn't know yet (**U**). In a hub, Malachite keeps the history and Files shows no marks.

## Add files from your computer

Drag files or folders from your file manager onto a folder in Files, and Articula copies them there. A closed folder opens while you hold them over it. The row of a file stands for its folder, and the space below the last row for the top.

A file that is there already stays as it is, and the new one gets the next free name: `level.csv` becomes `level 2.csv`. A message says what was added, such as *2 files added to data*, and offers **Undo**. {kbd}`Ctrl Z` takes it back too, while the keyboard is in **Files**.

A model is the exception: `Tank.mo` and `Tank 2.mo` would both hold `model Tank`. So a `.mo` file that holds the class of its own name is left out where one of its name is there already, and Articula says *Tank.mo was left out: this folder has a Tank.mo already*. Rename one of the two to have both. The same goes for a folder with a `package.mo`. The rest of what you dragged is added.

## Delete, and bring back

**Move to trash** in the menu, or {kbd}`Del`, takes a class out of the folder and keeps it in the trash. In a folder it stays there for 30 days. In a hub it stays until you empty the trash, unless you chose a time under **Keep in Trash** in the hub's settings.

- Straight after, press **Undo** in the message, or {kbd}`Ctrl Z` while Files has the focus. The last 50 steps in Files (deletes, renames, moves, and files made or dropped there) can be undone one by one.
- Later, open the **⋮** menu of Files and choose **Trash (n)…**, then **Restore**. If a newer class has the name by now, rename that one first. Otherwise the old class comes back beside it as `Tank (restored)`. Give it a name of its own with **Rename…**.

![The trash with two models and keys to restore or delete them.](../../shots/articula-manage-files-trash-light.webp)

*Deleted models stay in the trash of a folder for 30 days.*

**×** beside a file and **Empty trash…** in the same dialog remove files for good; both ask first.

## Troubleshooting

| Problem | Cause and fix |
| --- | --- |
| *… already exists* | The folder has a class of that name. Choose another one. |
| *both names must be Modelica identifiers, and none of Modelica's own words* | A class name starts with a letter or `_` and holds letters, digits and `_`. A word such as `model` or `time` is Modelica's own. |
| *Nothing is renamed: Impeller is already used in Plant.mo* | That model has a class, a part or an import with the new name already. Choose another name. |
| *Nothing is renamed: Plant.mo can't be changed, as it has a mistake in it* | Every model that uses the class is renamed, or none. Mend that file, or make it writable, and rename again. |
| *Nothing is renamed: there are more than 20,000 model files here, too many to look through* | Open the folder that holds the models you work on, and rename there. |
| A row has no **Rename…** or **Move to trash** | The folder is an example, which is read-only. [[guides/organise/open-examples\|Copy it]] to change it. |
| *Couldn't add …* | The message says why. A file over 2 GiB is refused at once: copy such a file with your file manager. Nothing goes into `.git`, `.paperboat` or `.articula`, and a guest of a shared hub can't add to its packages, or a name that begins with a dot. |
| Nothing lights up under what you drag | The folder is an example, which is read-only. |
| A class isn't in the trash any more | It was there for longer than the 30 days of a folder, or the time that the hub's settings give. Or somebody emptied the trash. |

## See also

- **Topics:** [[guides/organise/open-and-save|Open and save models]], [[guides/organise/make-a-package|Make a package]]
- **Reference:** [[reference/interface#files|Files]] and [[reference/interface#trash|Trash]] in the interface
- **Paperboat:** [Manage files](pb:paperboat/guides/organise/files), [The trash](pb:paperboat/guides/organise/trash)
