# Build an RC circuit from parts

You draw a voltage source charging a capacitor through a resistor, and plot the capacitor voltage. You need the Modelica Standard Library ([[guides/organise/manage-libraries|Manage libraries]]).

> [!note] Picture: articula-rc-circuit-diagram
> **Shows:** the finished circuit.
> **State:** the finished model `RC` of this page in the **Diagram** view, fitted; nothing selected.
> **Crop:** 16:10, the diagram.
> **Place:** Also in `tutorials/index.md`, table *Tutorials*, column 1, and in `index.md`, table *Featured examples*, column 1.
> **Alt:** The diagram of a circuit: a source, a resistor, a capacitor and a ground in a loop.
> **Caption:** The finished circuit. The notch says that it is balanced.

## Make the model

1. Press {kbd}`Ctrl N`, name the model `RC` and choose **Create**.
2. In the Text view, remove the `Real x` line and the equation `der(x) = -x`, so the model is empty. Press {kbd}`Ctrl S`.
3. Open the **Diagram** view.

## Place the parts

1. Press {kbd}`Ctrl B` to open Files and library, and choose the **Library** tab.
2. Search for `ConstantVoltage` and drag it onto the diagram. It is `Modelica.Electrical.Analog.Sources.ConstantVoltage`.
3. In the same way, add `Resistor` and `Capacitor` from `Modelica.Electrical.Analog.Basic`.
4. Add `Ground` from the same package.

You can also press {kbd}`/` on the diagram and type the name of a part.

## Wire them

1. Drag from the positive pin of the source to one pin of the resistor.
2. Drag from the other pin of the resistor to the positive pin of the capacitor.
3. Drag from the negative pin of the capacitor to the negative pin of the source.
4. Drag from the negative pin of the source to the ground.

To turn a part, select it and press {kbd}`R`.

## Set the values

1. Click the resistor and set `R` to `1k`.
2. Click the capacitor and set `C` to `1m`.
3. Click the source and set `V` to `5`.

A field takes SI prefixes: `1k` is 1000 and `1m` is 0.001.

## Simulate

1. Set the stop time in the notch to `5`.
2. Press {kbd}`Ctrl R`.
3. In the variables list, open the capacitor and tick its voltage `v`.

The plot shows the voltage rising towards 5 V. The time constant is R·C = 1 s, so after one second the voltage is about 3.2 V.

> [!note] Picture: articula-rc-circuit-plot
> **Shows:** the voltage of the capacitor, and the list of variables.
> **State:** `RC` run to 5 s; only `capacitor.v` ticked; the panel on **Plots**.
> **Crop:** the Simulate panel.
> **Alt:** A plot of a voltage that rises to 5 V, and the variables below it.
> **Caption:** The capacitor charges to 5 V. After one second it has 63 % of it.

## See also

- [[guides/write/draw-a-diagram|Draw a diagram]]
- [[guides/write/set-parameters|Set a part's parameters]]
- [[guides/see-results/plot-results|Plot results]]
