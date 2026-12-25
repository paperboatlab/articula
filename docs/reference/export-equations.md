# Equation export

Two kinds in the export dialog write down the equations of a model: **Flat model** as text to read, **Equations** as XML for a program. This page says what is in each file. [[guides/share/export-equations|Export equations]] shows the steps.

| Kind | File at first | What it has |
| --- | --- | --- |
| **Flat model** | `out/<model>.flat.mo` | The equations of all parts in one class, as Modelica text |
| **Equations** | `out/<model>.dae.xml` | The equations that are left to solve, their order, and every variable |

Both files go beside the model. **Equations** needs a model or a block, and **Flat model** takes a connector or a record too. The examples on this page come from the circuit in [[tutorials/rc-circuit|Build an RC circuit from parts]].

## The flat model

It is what **Flat model** in the Simulate panel shows: every parameter and variable with its full name, then every equation. [[guides/see-results/read-the-flat-model|Read the flat model]] explains a page of it. The names contain dots, such as `C1.v`, so OpenModelica doesn't open the file as a model.

## The stage of the equations

In every stage, variables that are equal are merged: of the 23 equations of the circuit, 4 are left. The **Stage** decides how these are written.

| Stage | The equations | The capacitor in the example |
| --- | --- | --- |
| **Back end**, at first | Each solved for the variable it gives, where possible | `der(C1.v) = C1.i / C1.C` |
| **Flat** and **Optimised** | As the model has them | `C1.i = C1.C * der(C1.v)` |

## The parts of the XML file

| Element | What it has |
| --- | --- |
| `variables` | Three lists, each with a `variable` for every name |
| … `orderedVariables` | What the equations give: the states and all else that changes |
| … `knownVariables` | Parameters, constants and inputs |
| … `aliasVariables` | Other names for a variable that is already there: `R1.i` is `C1.i` |
| `equations` | One `equation` for each unknown. An `algorithm` or a `whenEquation` stands here too |
| `simpleEquations` | What gives no variable: an `assert`, or a `reinit` |
| `initialEquations` | Equations for the start, in the stages **Flat** and **Optimised** |
| `zeroCrossingList` | The conditions that can cause an event |
| `functions` | The functions the model calls |
| `additionalInfo` | Which equation gives which variable, and the order of solving |

Parts that a model doesn't need are left out.

### A variable

| In the file | What it says |
| --- | --- |
| `name` | The full name |
| `variability` | `continuousState`, `continuous`, `discrete`, `parameter` or `constant` |
| `direction` | `input`, `output` or `none`, for the connectors of the model itself |
| `type` | `Real`, `Integer`, `Boolean`, `String`, or the values of an enumeration |
| `comment` | The description |
| `bindExpression` inside it | Its value or formula, such as `0.001` or `R1.T_ref` |
| `attributesValues` inside it | `quantity`, `unit`, `displayUnit`, `minValue`, `maxValue`, `nominal`, `initialValue`, `fixed` |

## Example: the order of solving

The element `bltBlock` holds the equations that are solved in one go. This script prints them in their order:

```python
import xml.etree.ElementTree as ET

dae = ET.parse("RC.dae.xml").getroot()
equations = {e.get("id"): e.text.strip() for e in dae.find("equations")}
for block in dae.iter("bltBlock"):
    print([equations[e.get("equationId")] for e in block])
```

```text
['R1.v = V1.V - C1.v']
['C1.i = R1.v / R1.R_actual']
['R1.LossPower = R1.v * C1.i']
['der(C1.v) = C1.i / C1.C']
```

The voltage of the capacitor is a state, so it is known at every moment. From it follow the voltage at the resistor, the current, the loss, and how fast the capacitor charges. Two or more equations in one block need each other, and are solved together at every step.

## On the command line

```sh
articula export RC.mo --model RC --as flat --out out/RC.flat.mo
articula export RC.mo --model RC --as equations --stage flat --out out/RC.dae.xml
```

`--stage` takes `flat`, `optimiser` or `backEnd`.

## See also

- **Topics:** [[guides/share/export-equations|Export equations]], [[guides/see-results/read-the-flat-model|Read the flat model]]
- **Concepts:** [[concepts/openmodelica|OpenModelica and Articula]]
