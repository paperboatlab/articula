# Make a model or another class

Do this to start a new model, block, connector, record or function.

> [!note] Picture: articula-make-a-class-new-class
> **Shows:** the New class sheet, filled in.
> **State:** the package `Tanks` of the tutorial *Make two tanks and a pipe* open; {kbd}`Ctrl Shift N`; name `Valve`, kind **model**, package `Tanks`.
> **Crop:** the sheet.
> **Alt:** The New class sheet with a name, five kinds, a package and a preview of the text.
> **Caption:** A model `Valve` in the package `Tanks`. The preview shows the text that Articula writes.

## Steps

1. Open the folder or hub that should hold the file.
2. For a plain model, press {kbd}`Ctrl N`, give it a name and choose **Create**.
3. For another kind, or to put it in a package, press {kbd}`Ctrl Shift N`.
4. Give the **name**.
5. Choose the kind: **model**, **block**, **connector**, **record** or **function**.
6. Choose the package. **workspace root** is the folder itself.
7. If it should extend another class, give the base class.
8. Check the preview and choose **Create class**.


## What you see

The new class opens, and Files lists its `.mo` file.

## Variations

- **A new package:** press {kbd}`Ctrl K` and choose **New package…**, or use the key at the head of Files.
- **No folder open:** a new model goes into `~/Documents/paperboat/articula`.

## If it doesn't work

- The name is refused: a class name starts with a letter or `_` and holds letters, digits and `_`.
- The commands are disabled: an example is read-only. Copy it first ([[guides/organise/open-examples|Open and copy an example]]).

## See also

- [[guides/organise/manage-files|Manage files]]
- [[guides/organise/make-a-package|Make a Paperboat package]]
- [[reference/commands|Commands]]
