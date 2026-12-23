# Station export

Writes a model as a `.pst` station: C++ of the model's equations, built to a WebAssembly module, for Simplicial. Only a model or a block can be exported.

Find it in {kbd}`Ctrl E`, under **For Paperboat**, or `articula export … --as station` and `--as linear-station`.

## Kinds

| Kind | Default file | What it is |
| --- | --- | --- |
| Station | `stations/<model>.pst` | The model as it is, nonlinear, events included |
| Linear station | `stations/<model>-linear.pst` | The model linearised at an operating point, as one block with ẋ = A x + B u, y = C x + D u. Inputs and outputs are counted from their values there, and x starts at 0 |

## Options

| Name | Values | Default | Meaning |
| --- | --- | --- | --- |
| Path | Auto, Equations | Auto | Both are the equations path |
| Operating point: Parameters | `name = value` | none | Linear station: parameter changes for the linearisation only |
| Operating point: At (s) | seconds | 0 | Linear station: the time; inputs are 0 |

## What is in the station

- The model's parameters are properties of its object, also those bound to them in parts.
- A parameter that decides the model's structure may be fixed at its value. The export's notes name it.
- A state with `fixed = true` starts at its `start` value, shown as `<state>_start`.
- A multibody model draws its shapes in Simplicial. A cone, pipe, gear wheel or spring is drawn as a cylinder, and a CAD file as its box.
- The station's name is the model's short name in kebab case.

The initial equations are solved with every input at 0, because the station starts before any input arrives. OpenModelica uses the inputs' values at the start.

## What a station cannot take

The export refuses these, naming them:

- `terminate`;
- a `when` inside an `if` or `for` equation, or an `if` or `for` inside a `when`;
- a `when` statement in an algorithm;
- `sample` and clocked partitions;
- `delay` and `spatialDistribution`;
- `initial()` outside a `when` condition, and `terminal()`;
- `floor`, `ceil`, `integer`, `div`, `mod` and `rem` outside `noEvent`, except in the body of a `when`;
- `initial algorithm`;
- initial equations that are not as many as the states that are not fixed (a model with none starts each such state at its `start`);
- tables read from a file (`tableOnFile = true`); tables given in the model work;
- external functions: with a binary library only, with includes outside the library's folders, with a record argument, an array or `String` output, more than one output, a computed `String` argument, or a language other than C.

## Needs

Simplicial, and podman or docker to build the module. No compiler is needed. Without a module no `.pst` is written.

## Example

```sh
articula export Lag.mo --model Lag --as station --out stations/lag.pst
```

## See also

- [[guides/share/export-a-station|Export a station]]
- [[concepts/stations|Stations]]
- [[technical/station-generator|The station generator]]
