# Balanced models

A model can be simulated when it has as many equations as unknowns.

## Why

Every unknown needs one equation to determine it. With fewer, values are free; with more, they conflict.

## In practice

- The notch shows the count while you edit: **balanced**, "under-determined by N" or "unbalanced".
- A parameter without a value shows as needing one.
- A flow connector left unconnected is legal in Modelica: its flow is zero. Articula points it out, and offers a Ground or a Fixed.
- Some connector types declare `equalityConstraint`, for example the frames of `MultiBody`. Their equations are not counted the same way.

## See also

- [[guides/run/check-a-model|Check a model]]
- [[reference/messages|Messages]]
