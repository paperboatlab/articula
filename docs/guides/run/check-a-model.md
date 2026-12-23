# Check a model

Do this after a change, to find errors before a run.

## Steps

1. Open the model.
2. Press {kbd}`Ctrl Shift C`, or choose **Check** in the top bar.
3. Read the result in the notch.
4. If there are errors, open the Console with {kbd}`` Ctrl ` `` and choose the **Messages** tab.

> [!note] Screenshot placeholder: articula-check-a-model-messages
> **Shows:** the Console on its Messages tab.
> **State:** a model with one undeclared variable, just checked.
> **Label:** 1 the count of errors and warnings; 2 one message; 3 Check model; 4 the badge on the Console key.
> **Crop:** whole window 1440x900. Light and dark.

## What you see

A check mark in the notch: the model is balanced and has no errors.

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
