# FMU export

Builds the model as a Functional Mock-up Unit for this computer, with OpenModelica's `buildModelFMU`, for another FMI tool.

Find it in {kbd}`Ctrl E`, **FMU**, or `articula export … --as fmu`.

| Name | Values | Default | Meaning |
| --- | --- | --- | --- |
| FMI | 2.0, 3.0 | 2.0 | Version |
| Kind | Co-simulation, Model exchange | Co-simulation | Who integrates |
| Solver | CVODE, Euler | CVODE | Inside a co-simulation unit |

The file is `out/<model>.fmu` beside the model. It holds native code, so it runs only on the same kind of computer, and it is not a station. In Julia:

```julia
using FMI
fmu = loadFMU("out/NewModel.fmu")
```

## See also

- [[guides/share/export-an-fmu|Export an FMU]]
