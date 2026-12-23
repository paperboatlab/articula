# Make a package

Do this to install your models as a library in every folder, or to share them.

> [!note] Picture: articula-make-a-package-dialog
> **Shows:** the Make a package dialog.
> **State:** the package `Tanks` of the tutorial *Make two tanks and a pipe* in the hub `Furuta Lab`; its row's menu, **Make a package from these…**; name `tanks`.
> **Crop:** the dialog.
> **Alt:** The Make a package dialog with the files, a name, a version and a licence.
> **Caption:** What the package holds, its name, its version and its licence.

## Steps

1. In **Files**, choose the models ({kbd}`Ctrl` click or {kbd}`Shift` click).
2. Right-click one and choose **Make a package from these…**.
3. Untick any file to leave out.
4. Give the **name**: a to z, 0 to 9 and `-`, at most 64 characters.
5. Check the version and the licence. They start at 0.1.0 and CC-BY-4.0.
6. Choose where the package goes. In a hub it is `packages/<name>/`.
7. Choose **Make package**.


## What you see

The library is loaded, and a notification offers **Show in Packages** and **Save as .pbpkg…**. Your files are copied, not moved.

## Variations

- In a hub the package is added to the hub's `hub.toml`, so everyone who opens the hub is offered it.
- A single model is wrapped in a `package.mo`; several go into one library named after the package.

## If it doesn't work

- The name is refused: the dialog says why. A package of that name installed already only warns.
- "Make a package" is off in an example.

## See also

- [Make a package (Paperboat)](pb:paperboat/guides/packages/make)
- [[concepts/libraries|Libraries]]
