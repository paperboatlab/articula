# Read the flat model

The flat model is what OpenModelica solves: one list of all variables and all equations, with every part opened up and every wire turned into equations. Read it when a result surprises you, or when you want to know what a library part computes.

## Open the flat model

Choose **Text** at the top right of the model. Above the text stands a switch with **Model**, **Flat model** and **C++** (1): press **Flat model**. {menu}`View > Flat model` and {menu}`Model > Show the flat model` go there too.

> [!note] Picture: articula-read-the-flat-model-view
> **Shows:** the Text view with **Flat model** chosen: the head with the switch, and the flat model of the circuit below it.
> **State:** the circuit `RC` of the RC tutorial, **Text** view, **Flat model**.
> **Labels:** 1 the switch Model, Flat model, C++, 2 Copy
> **Crop:** the model's panel.
> **Alt:** The flat model of a circuit in the Text view, with a switch for Model, Flat model and C++ above it.
> **Caption:** The flat model stands in the Text view, beside the model's own text.

The flat model follows the model as you change it. You can't edit it; **Copy** (2) puts it on the clipboard. **Model** takes you back to the model's text.

## See what the wires do

This is part of the flat model of the circuit in [[tutorials/rc-circuit|Build an RC circuit from parts]], a source `V1`, a resistor `R1`, a capacitor `C1` and a ground `G1`. Each wire has become two kinds of equations. The voltages at its ends are equal, and the currents that flow into the joined pins add up to zero:

```modelica
  C1.p.v = R1.n.v;
  C1.p.i + R1.n.i = 0.0;
```

## See what a part does

The variables of a part start with its name. The capacitor brings the equation you expect, and three more that tie its own voltage and current to its pins:

```modelica
  C1.i = C1.C * der(C1.v);
  0.0 = C1.p.i + C1.n.i;
  C1.i = C1.p.i;
  C1.v = C1.p.v - C1.n.v;
```

The resistor holds a surprise. The one in the library depends on its temperature:

```modelica
  R1.R_actual = R1.R * (1.0 + R1.alpha * (R1.T_heatPort - R1.T_ref));
  R1.v = R1.R_actual * R1.i;
```

Its temperature coefficient `alpha` is 0 until you set it, so here it is a plain resistor. The declarations above the equations have the unit and the meaning of every name.

## See the equations of a station

**C++**, beside **Flat model**, shows the C++ code that Articula writes when you export the model as a [[concepts/stations|station]]. It opens on the file with the equations. They are the same ones, in the order in which they are computed, each giving the value of one variable. When a model can't become a station, this is where you read why.

## See also

- **Topics:** [[guides/share/export-equations|Export equations]] to keep the flat model in a file, [[guides/run/check-a-model|Check a model]]
- **Concepts:** [[concepts/models-and-text|Models and text]], [[concepts/balance|Balanced models]]
