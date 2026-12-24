# Control a model in Simplicial

A pump fills a tank that leaks through a drain, and the water should stand at one metre whatever the drain does. You write the tank in Articula, hand it to Simplicial as a *station*, and build the controller around it there.

> [!note] Picture: articula-station-for-simplicial-flow
> **Shows:** the finished flow in Simplicial, with the level on the Board.
> **State:** the folder `tank` of this page, with the exported station and a copy of `tank-level.psf` (beside this page); the flow open in Simplicial, the view **Commander**; the card of the tank in the middle of the Station panel; run once.
> **Crop:** 16:10, the three panels.
> **Place:** Also in `tutorials/index.md`, table *Tutorials*, second row, column 2, and in `index.md`, table *Featured examples*, column 3.
> **Alt:** Simplicial with the card of a tank, a flow with a Sum, a PID and the tank, and a graph of a level that settles.
> **Caption:** The tank from Articula in Simplicial: its properties, the flow around it, and the level that settles at one metre.

## Before you start

You need Simplicial, which you install from the **Apps** page of the Launcher ([Add an app](pb:paperboat/guides/install/add-an-app)). Articula builds the station in a container, so Podman or Docker must be there too.

## Write the tank

1. Open an empty folder with {kbd}`Ctrl Shift O`, for example `tank`.
2. Press {kbd}`Ctrl N`, type `Tank` and press **Create**.
3. Choose **Text**, replace the text with this, and press {kbd}`Ctrl S`:

```modelica
model Tank "A tank with a pump and a drain"
  parameter Real A = 0.5 "Area of the base in m2";
  parameter Real k = 0.01 "Size of the drain";
  Modelica.Blocks.Interfaces.RealInput q_in "Flow from the pump in m3/s";
  Modelica.Blocks.Interfaces.RealOutput h(start = 0, fixed = true) "Level in m";
equation
  A * der(h) = q_in - k * sqrt(max(h, 0));
  annotation(Icon(graphics = {
    Rectangle(extent = {{-60, -80}, {60, 10}}, pattern = LinePattern.None,
      fillColor = {2, 132, 199}, fillPattern = FillPattern.Solid),
    Line(points = {{-60, 80}, {-60, -80}, {60, -80}, {60, 80}}, thickness = 1)}));
end Tank;
```

The pump brings `q_in`. The drain takes away more, the higher the water stands: what runs through a hole in the floor grows with the square root of the level. The difference between the two fills the tank. `max(h, 0)` keeps the root from failing when a computed level is a hair below zero.

`q_in` and `h` are connectors, an input and an output. They are all that a controller sees of the tank. The last lines draw its icon, a glass with blue water, which is also the face of the tank in Simplicial.

The notch says **balanced**, with 2 equations for 2 unknowns.

## Try it alone

An input needs a signal before the model can run by itself.

1. Above the plot, choose **step** for `q_in`. Type `0.01` as the **height** and `50` after **at t**.
2. Point at the notch, type `600` in the **stop** field and press {kbd}`Enter`.
3. In the list below the plot, leave only `h` ticked.

![[data/tank-constant.csv]]

*From 50 seconds on the pump gives 10 litres a second.*

The level rises ever more slowly, because more and more drains away. After 202 seconds of pumping the water stands at 0.9 m. Close to one metre as much leaves as comes in.

## Export the station

1. Press {kbd}`Ctrl E` and choose **Station** under **For Paperboat**.
2. Press **Export station**.

Articula writes the equations as a program and packs it into the file `stations/tank.pst`. This takes a minute or two.

## Open it in Simplicial

1. In **Files**, open the folder `stations` and click `tank.pst`. A card opens over the model.
2. Press **Open in Simplicial**. The window turns into Simplicial and stays in the same folder; {kbd}`Alt Left` takes you back.
3. Press **New blank flow**.

The new flow already holds your first test: a Step on the input of the tank, and a Graph of its level. It needs the same numbers as before.

4. Double-click the Step. On its card, set **at** to `50` and **value** to `0.01`.
5. Point at **Run** at the foot of the window, open its **⋮** and set the length to `600`.
6. Press {kbd}`Ctrl R`, then {kbd}`Alt 3` for the Board.

The Graph draws the curve you know. Under it stands `0.997`, the level after 600 seconds, as in Articula.

## Add the controller

Somebody at the pump would look at the level, see how much is missing to one metre, and open the pump accordingly. Two blocks do the same. A Sum takes the level away from the wanted level, and a PID turns what is missing into a flow.

![[tank-level.psf]]

*The flow you build: the wanted level, what is missing, the controller, the tank and the Graph.*

1. Press {kbd}`Alt 2` to go back to the Flow. Press **Add block**, search for `sum`, and drag its card onto the wire between the Step and the Tank. The Sum now sits in the wire.
2. Drag a PID onto the wire between the Sum and the Tank in the same way. **Arrange** gives the blocks room again.
3. Draw a wire from the output of the Tank to the lower input of the Sum. The loop is closed.
4. Double-click each block and set its values:

| Block | Setting | Value | What it means |
| --- | --- | --- | --- |
| Step | **value** | `1` | The wanted level in metres |
| Sum | **signs** | `+-` | The wanted level minus the level |
| PID | **kp** | `0.05` | The flow in m³/s for each metre that is missing |
| | **u_max** | `0.02` | The most the pump can give. **u_min** stays at `0`: it can't suck water out |

5. Press {kbd}`Ctrl R`.

The level rises faster than before, and then stops at 0.819 m. This controller opens the pump only while water is missing. So the level settles where the missing 18 cm open it just as far as the drain asks for.

6. Set **ki** of the PID to `0.001` and run again.

The PID now also adds up what has been missing so far. This sum keeps the pump open when the level is right. These are the three runs together:

![[data/tank-controlled.csv]]

*The level with the constant flow of the first test, with **kp** alone, and with **kp** and **ki**.*

For the first 20 seconds the pump gives all it can, 20 litres a second. The water stands at 0.9 m after 51 seconds, where the constant flow took 202, and at 1.000 m at the end.

## Enlarge the drain

The parameters of the model are properties of the tank in Simplicial. So you can change the tank there, without Articula and without a new export.

1. Press {kbd}`Alt 1`. The Station page shows the tank as a card with `A`, `k` and `h_start`, the level at the start.
2. Set `k` to `0.015`: the drain now takes half as much again.
3. Press {kbd}`Ctrl R`, then {kbd}`Alt 3`.

The level ends at 1.000 m again, because the controller opens the pump further, to 15 litres a second. The 10 litres of the first test would hold only 0.44 m.

## Go on from here

- Make the tank twice as wide, with `A` at `1`. The level now goes a little over the mark, to 1.006 m, before it settles.
- Change the model in Articula, for example with a second drain, and export it to the same file. When you open the file in Simplicial again, your flow still fits, because the tank has kept its input `q_in` and its output `h`.
- [Tune a motor controller](pb:simplicial/tutorials/closed-loop-control) shows how to find good values for a PID.

## See also

- **Topics:** [[guides/share/export-a-station|Export a station]], [[guides/run/drive-inputs|Give an input a signal]], [[guides/write/choose-the-interface|Choose inputs and outputs]]
- **Concepts:** [[concepts/stations|Stations]]
- **Reference:** [[reference/export-station|Station export]]
