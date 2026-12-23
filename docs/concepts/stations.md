# Stations

A station is a `.pst` file that holds a model as a block Simplicial can run, with its parameters and a built module.

## Why

A station runs inside a flow as WebAssembly, without OpenModelica. So the person who runs the flow needs only Simplicial.

## In practice

- Articula writes the model's equations as C++, with `omc` doing the symbolic work.
- The parameters you marked as Paperboat parameters are properties of the station's object. Inputs and outputs are its ports.
- Some parts of Modelica cannot be written this way, and the export says which.
- A **linear station** is the model linearised at an operating point: one block with A, B, C and D.
- An **FMU** is a different thing: native code for one computer, for other tools.

## See also

- [[reference/export-station|Station export]]
- [[technical/station-generator|The station generator]]
