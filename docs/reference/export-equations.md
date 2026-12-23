# Equation export

The model's equations as OpenModelica makes them.

Find them in {kbd}`Ctrl E`, or `articula export … --as flat` and `--as equations`.

| Kind | Default file | Made with | Content |
| --- | --- | --- | --- |
| Flat model | `out/<model>.flat.mo` | `instantiateModel` | Every equation and variable in one class |
| Equations | `out/<model>.dae.xml` | `dumpXMLDAE` | XML, at a stage, with how each equation is solved |

| Name | Values | Default | Meaning |
| --- | --- | --- | --- |
| Stage (Equations) | Flat, Optimised, Back end | Back end | How far the equations are processed |

## Example

```sh
articula export Ball.mo --model Ball --as equations --stage optimiser
```

## See also

- [[guides/see-results/read-the-flat-model|Read the flat model and the C++]]
