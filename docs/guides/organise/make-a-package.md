# Make a package

Turn models that you use again and again into a library of your own. The models of every folder can then use it, like the Modelica Standard Library, and you can give it to others as one file.

A Paperboat package is a folder with your files, a name, a version and a licence. For models it holds a Modelica library.

## Make a package from your models

The example is the Modelica package `Tanks` from the tutorial [[tutorials/two-tanks|Make two tanks and a pipe]].

1. In **Files**, click the first class in `Tanks`, then the last one with {kbd}`Shift` held down. {kbd}`Ctrl` click adds single classes.
2. Right-click one of them and choose **Make a package from these…**.
3. Type the name of the package, `tanks`. Small letters, digits and `-` are allowed.
4. Press **Add files…** and tick `Tanks/package.mo`, the file that holds the classes together.
5. Look at **Where**. In a hub, the package goes into the hub. In a folder, press **Choose…** and say where to put it.
6. Press **Make package**.

> [!note] Picture: articula-make-a-package-dialog
> **Shows:** the Make a package dialog.
> **State:** the finished package `Tanks` of the tutorial *Make two tanks and a pipe* in the hub `Furuta Lab`, with no package of that name there yet; its classes chosen in Files with {kbd}`Shift` click; **Make a package from these…** in the row menu; name `tanks`; **Add files…** pressed and `Tanks/package.mo` ticked.
> **Crop:** the dialog.
> **Place:** Also in `reference/interface.md`, section *Make a package*, after its first paragraph.
> **Alt:** The Make a package dialog with a name, the files, what they become and a licence.
> **Caption:** The name, the files, and what they become: a Modelica library.

The dialog shows what comes out before you press the key. **It becomes** says that the files turn into a Modelica library, and what it is called there: here `Tanks`. Your own files stay where they are; the package gets copies.

A Modelica package keeps its name, so the name you type is the same one in small letters. For `WaterTanks` it is `water-tanks`. Classes that lie loose in the folder need no `package.mo`. Their library is named after what you type: a loose `Tank` in the package `water-tanks` becomes `WaterTanks.Tank`.

The package is version 0.1.0 and has the licence CC-BY-4.0, which lets everybody use and change the models if they name you. You can choose another one in the dialog.

## Use it

**Install it for me now** is on, so the library is there at once: open the **Library** tab and find it below the Modelica Standard Library. You place its parts like any others.

After the next start of Articula, the tab lists the library again as soon as you open a model that uses it. To see it before that, choose {menu}`Model > Load a library…`, type `Tanks` and press **Load**.

## Give it to others

- **As a file:** press **Save as .pbpkg…** in the message that says the package is made, and choose a folder. The bell at the top right keeps the message. The other person installs that file with Paperboat.
- **In a hub:** leave **In this hub** chosen under **Where**. The package travels with the hub, and Paperboat offers it to everyone who opens it.

[Make a package](pb:paperboat/guides/packages/make) in the Paperboat guide shows how to release a second version and how to publish a package.

## Troubleshooting

| Problem | Cause and fix |
| --- | --- |
| **Make a package from these…** is grey | You chose a package or nothing. Choose the classes themselves. |
| **Make package** is grey | The name is missing or can't be used, or there is no place yet: press **Choose…** under **Where**. |
| *tanks is already in this folder.* | An earlier package of this name lies there. Choose another name or place. |
| *A package named tanks is installed* | You have one of that name from somewhere else. Both would be called the same, so choose another name. |
| *Tanks couldn't be loaded: open it from Load library* | The classes lie in a Modelica package, and its `package.mo` wasn't ticked. Remove the package as in the next row and make it again. |
| *Furuta Lab already has tanks in its [packages]* | The hub knows an earlier package of this name. To replace it, run `paperboat package remove tanks` in a terminal, delete the folder `packages/tanks`, and delete the line `tanks = …` in the hub's file `.paperboat/hub.toml`. |

## See also

- **Topics:** [[guides/organise/manage-libraries|Install Modelica libraries]], [[guides/write/draw-an-icon|Draw an icon]]
- **Concepts:** [[concepts/libraries|Libraries]]
- **Paperboat:** [Make a package](pb:paperboat/guides/packages/make), [Install a package](pb:paperboat/guides/packages/install)
