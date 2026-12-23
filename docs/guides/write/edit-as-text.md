# Write a model as text

Do this to write equations, algorithms or anything a diagram cannot show.

> [!note] Picture: articula-edit-as-text-error
> **Shows:** a missing semicolon marked in the text.
> **State:** the model `Coffee` of *Getting started with Articula* in the **Text** view, with the semicolon after its equation deleted; the pointer on the marked place, so that its message shows.
> **Crop:** the text and the message.
> **Alt:** A line of a model underlined, with a message and a key that adds the semicolon.
> **Caption:** The line with the mistake is marked. **Add ;** repairs it.

## Steps

1. Open the model and choose the **Text** view.
2. Edit the Modelica source.
3. Press {kbd}`Ctrl S`.
4. Press {kbd}`Ctrl Shift C`.

## What you see

The diagram and the variables show the saved text. If OpenModelica cannot read it, the line is marked, with **Add ;** where a semicolon is missing.

## Variations

- **Editor keys:** {menu}`Edit > Editor keys` chooses **Standard**, **Vim** or **Helix**.
- **Look and behaviour:** font, size, line height, tab size, wrapping and completion are in [[reference/settings|Settings]].
- **Undo:** the text keeps its own undo history, apart from the diagram's.

## If it doesn't work

- The file changed on disk since Articula read it: choose **Load from disk** to drop your changes, **Keep mine** to write yours over it, or **Not now**.
- "Saved, but omc can't read it": fix the marked line and save again.
- A save is refused because something would be lost: see [[reference/messages|Messages]].

## See also

- [[concepts/models-and-text|Models and text]]
- [[reference/shortcuts|Shortcuts]]
