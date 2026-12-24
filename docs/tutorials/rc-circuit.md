# Build an RC circuit from parts

A battery charges a capacitor through a resistor. You draw the circuit from parts of the library, without writing an equation, and plot how the voltage of the capacitor climbs to that of the battery.

> [!note] Picture: articula-rc-circuit-diagram
> **Shows:** the finished circuit.
> **State:** the finished model `RC` of this page in the **Diagram** view, fitted; nothing selected.
> **Crop:** 16:10, the diagram.
> **Place:** Also in `tutorials/index.md`, table *Tutorials*, column 1, and in `index.md`, table *Featured examples*, column 1.
> **Alt:** The diagram of a circuit: a source, a resistor, a capacitor and a ground in a loop.
> **Caption:** The finished circuit. The notch says that it is balanced.

## Before you start

You need the Modelica Standard Library, which has the parts. Articula offers it at its first start, and [[guides/organise/manage-libraries|Install Modelica libraries]] shows how to get it later.

## Make an empty model

1. Open an empty folder with {kbd}`Ctrl Shift O`, for example `circuits`.
2. Press {kbd}`Ctrl N`, type `RC` and choose **Create**.
3. Choose **Diagram** at the top right, if another view shows.

You see an empty sheet. The notch at its foot says **balanced**: nothing to solve, nothing missing.

## Place the parts

Press {kbd}`Ctrl B`, choose the **Library** tab and type `ConstantVoltage` in its search field. Drag the card onto the left half of the sheet. The source gets the name `V1`.

Place three more parts in the same way. Several libraries have a resistor. Take the first card each time, the one that says `Electrical.Analog`.

| Part | Where | Its name |
| --- | --- | --- |
| `ConstantVoltage` | Left | `V1` |
| `Resistor` | Top, in the middle | `R1` |
| `Capacitor` | Right | `C1` |
| `Ground` | Below the source | `G1` |

The source and the capacitor lie on their sides. Click each of them and press {kbd}`R` once. Now both stand upright, with the plus at the top.

## Wire them

A wire goes from one pin to another. Drag from the first and let go on the second:

1. The upper pin of `V1` to the left pin of `R1`.
2. The right pin of `R1` to the upper pin of `C1`.
3. The lower pin of `C1` to the lower pin of `V1`.
4. The pin of `G1` to the lower pin of `V1`.

The notch says *3 parameters need a value*. The circuit is complete, but its parts have no values yet.

The ground has no effect on the current. It says which point of the circuit is at 0 V. Without it, only differences between voltages would be known, and the simulation would fail.

## Set the values

A click on a part opens a card with its values.

1. Click `R1`, change `R` to `1k` and press {kbd}`Enter`. That is 1000 Ω.
2. Click `C1` and change `C` to `1m`. That is 0.001 F.
3. Click `V1` and change `V` to `5`.
4. Double-click `C1`, type `v(start = 0, fixed = true)` under **Modifiers** and press **OK**.

The last step says that the capacitor is empty at the start. Without it, OpenModelica assumes the same but gives a warning.

Now the notch says **balanced**. Point at it, and it shows `23 / 23`: there are 23 equations for 23 unknowns, and all of them come from the parts and the wires.

## Run it

1. In the open notch, type `5` in the **stop** field.
2. Press {kbd}`Ctrl R`.

The plot has three curves. Articula chose them itself: the voltage of the capacitor, `C1.v`, and two currents. The currents are a thousand times smaller than the voltage, so they lie on the axis.

3. In the list below the plot, open `C1` and `R1` and untick `i` in both.

> [!note] Picture: articula-rc-circuit-plot
> **Shows:** the voltage of the capacitor, and the list of variables.
> **State:** `RC` with R 1k, C 1m and V 5, run to 5 s once; only `C1.v` ticked; the panel on **Plots**.
> **Crop:** the Simulate panel.
> **Alt:** A plot of a voltage that rises to 5 V, and the variables below it.
> **Caption:** The capacitor charges to 5 V. After one second it has 63 % of it.

The voltage climbs fast at first and then more and more slowly. After one second it is 3.16 V, 63 % of the 5 V of the battery. That is the time constant of the circuit, R · C = 1000 Ω · 0.001 F = 1 s. At the end of the run, 4.97 V are reached.

Press **+** beside **Plot 1** for a second plot and tick `i` under `C1`. The current starts at 5 mA and dies away. The fuller the capacitor is, the less voltage is left for the resistor to drive a current.

## Change a part

Click `R1` on the diagram, change `R` to `2k`, and press {kbd}`Ctrl R` again. Go back to **Plot 1** and click the chip **run 1** below it. Now both runs are in the plot, the earlier one dashed:

![[data/rc-circuit.csv]]

With twice the resistance the capacitor needs twice as long: it has 1.97 V after one second and 4.59 V after five.

Press {kbd}`Ctrl S` to keep the model.

## What you have drawn

Choose **Text** at the top right. This is the whole circuit, as Articula wrote it. Only the places of the parts on the sheet are left out here:

```modelica
model RC
  Modelica.Electrical.Analog.Sources.ConstantVoltage V1(V = 5);
  Modelica.Electrical.Analog.Basic.Resistor R1(R = 2000);
  Modelica.Electrical.Analog.Basic.Capacitor C1(C = 0.001,
    v(start = 0, fixed = true));
  Modelica.Electrical.Analog.Basic.Ground G1;
equation
  connect(R1.p, V1.p);
  connect(C1.p, R1.n);
  connect(V1.n, C1.n);
  connect(V1.n, G1.p);
end RC;
```

Each part is a line, and so is each wire. [[concepts/models-and-text|Models and text]] explains what they mean.

## See also

- **Topics:** [[guides/write/draw-a-diagram|Draw a diagram]], [[guides/write/set-parameters|Set the parameters of a part]], [[guides/see-results/plot-results|Plot results]]
- **Tutorials:** [[tutorials/two-tanks|Make two tanks and a pipe]] builds the parts too
