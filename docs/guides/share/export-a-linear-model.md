# Export a linear model

Do this to design a controller from the model's A, B, C and D matrices.

> [!note] Picture: articula-export-a-linear-model-dialog
> **Shows:** the export dialog on Linear model, with an operating point.
> **State:** the model of this page; {kbd}`Ctrl E`; **Linear model**, language **Python**, an operating point filled in.
> **Crop:** the dialog.
> **Alt:** The export dialog with a language, an operating point and a time.
> **Caption:** The operating point is where the model is made linear.

## Steps

1. Open the model.
2. Press {kbd}`Ctrl E` and choose **Linear model**.
3. Set the operating point: parameter changes such as `alpha0 = 0`, and a time in **At**.
4. Choose the language: Julia, Python, MATLAB or Modelica.
5. Export.

## What you see

A file in the model's `out/` folder, by default `<model>-lin` with the language's extension.

## Variations

- **A linear block for Simplicial:** export a **Linear station** instead.
- **A controller back into the model:** see [[guides/share/import-data|Import parameters, data and controllers]].

## If it doesn't work

- "linearize wrote nothing": OpenModelica refused the model. Check it first. A linearisation may take up to 10 minutes.

## See also

- [[reference/export-linear-model|Linear model export]]
