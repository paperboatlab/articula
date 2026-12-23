# Manage libraries

Do this to install a Modelica library, or to change its version. Libraries are yours: installed once, they are there in every folder.

## Steps

1. Choose {menu}`Model > Libraries…`.
2. Under **Add libraries**, find the library in the index.
3. Choose a version and add it.

> [!note] Screenshot placeholder: articula-manage-libraries-dialog
> **Shows:** the Modelica libraries dialog.
> **State:** the Modelica Standard Library and one other library installed; the index list open.
> **Label:** 1 Installed; 2 Add libraries; 3 the version picker; 4 Upgrade all; 5 Reload.
> **Crop:** the dialog. Light and dark.

## What you see

The library shows under **Installed**, and in the **Library** tab without a restart.

## Variations

- **Newest of each:** **Upgrade all**. A library that came with a package changes only with that package.
- **Load by name or file:** {menu}`Model > Load a library…`. Choose one in the list, or type a name or a `package.mo` in the folder, then **Load**.
- **From a terminal:** `paperboat package install modelica-standard-library`.
- **Removed libraries** stay loaded until Articula restarts.

## If it doesn't work

- "the package index could not be read": check the network and try again.
- "came with the package": update or remove that package ([Update and remove packages](pb:paperboat/guides/packages/update-remove)).

## See also

- [[concepts/libraries|Libraries]]
- [[guides/organise/get-a-missing-library|Get a library a model needs]]
