# Export and share models

Take a model out of Articula, bring values in, and work on it with others.

Other people and other programs can use your model without Articula. What you export depends on who uses it next. A **station** or an **FMU** is a program that runs the model: a station in a Simplicial flow, an FMU in many other simulation programs. A **linear model** is what you design a controller with. The equations and the results come as files that you can read, print or give to a script. All of these are kinds of the same dialog, which {kbd}`Ctrl E` opens. It also shows the command that does the same in a terminal.

The way back works too. You can bring values into a model from a file, for example a signal that you measured. And in a shared hub, several people work on the same models at the same time.

## Topics

### Export

```toctree hidden
[[guides/share/export-a-station]]
[[guides/share/export-an-fmu]]
[[guides/share/export-a-linear-model]]
[[guides/share/export-equations]]
[[guides/share/export-results]]
```

- [[guides/share/export-a-station|Export a station]]: run the model as a block in a Simplicial flow
- [[guides/share/export-an-fmu|Export an FMU]]: run it in another simulation program, or many times from a script
- [[guides/share/export-a-linear-model|Export a linear model]]: get the matrices A, B, C and D to design a controller
- [[guides/share/export-equations|Export equations]]: keep the equations as text, or as XML for a program that works with them
- [[guides/share/export-results|Export results]]: take the numbers of a run to Julia, Python or a spreadsheet

### Import

```toctree hidden
[[guides/share/import-data]]
```

- [[guides/share/import-data|Import parameters and data]]: fill in measured parameters, a recorded signal or the gain of a controller

### Work together

```toctree hidden
[[guides/share/work-in-a-shared-hub]]
```

- [[guides/share/work-in-a-shared-hub|Work in a shared hub]]: edit models together, and see each other's changes at once

## Examples

| Example | What it shows |
| --- | --- |
| [[tutorials/station-for-simplicial\|Control a model in Simplicial]] | A tank as a station, and a controller around it |
| [[guides/share/export-a-linear-model\|Export a linear model]] | A controller gain computed from the matrices |

## Related information

- [[concepts/stations|Stations]]: what a station is and when a model can be one
- [[reference/export-station|Station export]], [[reference/export-fmu|FMU export]], [[reference/export-linear-model|Linear model export]], [[reference/export-equations|Equation export]]: every option and limit
- [[with-other-apps|Work with other apps]]
