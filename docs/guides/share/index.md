# Export and share models

Take a model out of Articula, bring values in, and work on it with others.

What you export depends on who uses it next:

| You want to | Export |
| --- | --- |
| run the model as a block in a Simplicial flow | [[guides/share/export-a-station\|a station]] |
| run it in another simulation program | [[guides/share/export-an-fmu\|an FMU]] |
| design a controller for it | [[guides/share/export-a-linear-model\|a linear model]] |
| work with its equations | [[guides/share/export-equations\|the flat model or the equations as XML]] |
| work with the numbers of a run | [[guides/share/export-results\|results as a table]] |

All of them are kinds of the same dialog, which {kbd}`Ctrl E` opens. It writes one file, and shows the command that does the same in a terminal.

## Topics

### Export

```toctree
[[guides/share/export-a-station]]
[[guides/share/export-an-fmu]]
[[guides/share/export-a-linear-model]]
[[guides/share/export-equations]]
[[guides/share/export-results]]
```

### Import

```toctree
[[guides/share/import-data]]
```

### Work together

```toctree
[[guides/share/work-in-a-shared-hub]]
```

## Examples

| Example | What it shows |
| --- | --- |
| [[tutorials/station-for-simplicial\|Control a model in Simplicial]] | A tank as a station, and a controller around it |
| [[guides/share/export-a-linear-model\|Export a linear model]] | A controller gain computed from the matrices |

## Related information

- [[concepts/stations|Stations]]: what a station is and when a model can be one
- [[reference/export-station|Station export]], [[reference/export-fmu|FMU export]], [[reference/export-linear-model|Linear model export]], [[reference/export-equations|Equation export]]: every option and limit
- [[with-other-apps|Work with other apps]]
