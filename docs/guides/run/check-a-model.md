# Check a model

Do this after a change, to find errors before a run.

## Steps

1. Open the model.
2. Press {kbd}`Ctrl Shift C`, or choose **Check** in the top bar.
3. Read the result in the notch.
4. If there are errors, open the Console with {kbd}`` Ctrl ` `` and choose the **Messages** tab.

> [!note] Picture: articula-check-a-model-notch
> **Shows:** the open notch of a model with one equation too few.
> **State:** the model `Tank` of this page without its last equation, saved and checked; the notch open.
> **Crop:** the notch and the lines of text above it.
> **Alt:** The notch says under-determined by 1.
> **Caption:** The notch counts: three unknowns, two equations.

## What you see

A check mark in the notch: the model is balanced and has no errors.

> [!note] Picture: articula-check-a-model-messages
> **Shows:** an error in the Console, with its file and line.
> **State:** the model `Tank` of this page with the misspelt name, checked; the Console on **Messages**; the error selected.
> **Crop:** the Console.
> **Alt:** An error card in the Console with the name that was not found and a link to its line.
> **Caption:** A message says what is wrong and where. Its link opens the line.

## Variations

- **After a save in the Text view** the check runs by itself.
- **A whole package:** in Files, open the package's menu and choose **Check all**. It checks every model, block and class, skips partial ones, and ends with how many pass. The rows carry marks.
- **From a terminal:** `articula check Model.mo` ([[reference/commands|Commands]]).

## If it doesn't work

- "under-determined" or "unbalanced": see [[concepts/balance|Balance]].
- "X.y needs a value": set that parameter.
- An unconnected flow port is legal, but may be what you forgot. The notch offers **Fix: Ground** for an electrical pin and **Fix: Fixed** for a flange.
- Articula says it did not run this folder's code: see [[concepts/openmodelica|OpenModelica and Articula]].

## See also

- [[reference/messages|Messages]]
- [[reference/interface|Interface]]
