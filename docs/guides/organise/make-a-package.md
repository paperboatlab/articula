# Make a package

Turn models that you use again and again into a library of your own. It then stands beside the Modelica Standard Library in every folder, and you can give it to others as one file.

A Paperboat package is a folder with your files, a name, a version and a licence. For models it holds a Modelica library.

## Make a package from your models

The example is the package with a tank and a pipe from the tutorial [[tutorials/two-tanks|Make two tanks and a pipe]].

1. In **Files**, click the first class, then the others with {kbd}`Ctrl` held down.
2. Right-click one of them and choose **Make a package from these…**.
3. Type the name of the package, `tanks`. Small letters, digits and `-` are allowed.
4. Press **Make package**.

> [!note] Picture: articula-make-a-package-dialog
> **Shows:** the Make a package dialog.
> **State:** the finished package `Tanks` of the tutorial *Make two tanks and a pipe* in the hub `Furuta Lab`; its classes chosen in Files with {kbd}`Ctrl` click; **Make a package from these…** in the row menu; name `tanks`.
> **Crop:** the dialog.
> **Place:** Also in `reference/interface.md`, section *Make a package*, after its first paragraph.
> **Alt:** The Make a package dialog with a name, the files, what they become and a licence.
> **Caption:** The name, the files, and what they become: a Modelica library.

The dialog shows what comes out before you press the key. **It becomes** says that the files turn into a Modelica library, and what it is called there. Your own files stay where they are; the package gets copies.

The package is version 0.1.0 and has the licence CC-BY-4.0, which lets everybody use and change the models if they name you. You can choose another one in the dialog.

## Use it

**Install it for me now** is on, so the library is there at once: open the **Library** tab and find it below the Modelica Standard Library. You place its parts like any others.

## Give it to others

- **As a file:** press **Save as .pbpkg…** in the message that says the package is made. The other person installs that file with Paperboat.
- **In a hub:** choose **In this hub** under **Where**. The package travels with the hub, and Paperboat offers it to everyone who opens it.

[Make a package](pb:paperboat/guides/packages/make) in the Paperboat guide shows how to release a second version and how to publish a package.

## Troubleshooting

| Problem | Cause and fix |
| --- | --- |
| **Make a package from these…** is grey | You chose a package or nothing. Choose the classes themselves. |
| *tanks is already in this folder.* | An earlier package of this name lies there. Choose another name or place. |
| *A package named tanks is installed* | You have one of that name from somewhere else. Both would be called the same, so choose another name. |

## See also

- **Topics:** [[guides/organise/manage-libraries|Install Modelica libraries]], [[guides/write/draw-an-icon|Draw an icon]]
- **Concepts:** [[concepts/libraries|Libraries]]
- **Paperboat:** [Make a package](pb:paperboat/guides/packages/make), [Install a package](pb:paperboat/guides/packages/install)
