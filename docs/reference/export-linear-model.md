# Linear model export

Writes the matrices A, B, C and D of the model at an operating point, with OpenModelica's `linearize`.

Find it in {kbd}`Ctrl E`, **Linear model**, or `articula export … --as linear`.

| Name | Values | Default | Meaning |
| --- | --- | --- | --- |
| Operating point: Parameters | `name = value` | none | Parameter changes for the linearisation |
| At (s) | seconds | 0 | Time of the operating point |
| Language | Julia, Python, MATLAB, Modelica | Julia | Language of the file |

The file is `out/<model>-lin` with `.jl`, `.py`, `.m` or `.mo`, beside the model. The Julia file is a function that returns the matrices and the names of the states, inputs and outputs, ready for Julix to `include`. A linearisation may take up to 10 minutes.

## Example

```sh
articula export Furuta.mo --model Furuta --as linear --set alpha0=0 --lang julia --out pendulum-lin.jl
```

## See also

- [[guides/share/export-a-linear-model|Export a linear model]]
