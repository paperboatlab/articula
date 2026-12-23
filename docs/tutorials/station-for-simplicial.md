# Control a model in Simplicial

You export a first-order model with an input and an output, and run it in Simplicial. You need Simplicial installed and podman or docker, which build the station's module.

## Write the model

1. Make a folder for the work and open it with {kbd}`Ctrl Shift O`.
2. Press {kbd}`Ctrl N`, name the model `Lag` and choose **Create**.
3. In the Text view, replace the text with:

```modelica
model Lag
  "A first-order lag."
  parameter Real T = 0.5 "Time constant, s";
  Modelica.Blocks.Interfaces.RealInput u;
  Modelica.Blocks.Interfaces.RealOutput y;
  Real x(start = 0, fixed = true);
equation
  T * der(x) = u - x;
  y = x;
end Lag;
```

4. Press {kbd}`Ctrl S`, then {kbd}`Ctrl Shift C`.

## Try it first

1. In the stimulus row, set the input `u` to **step**.
2. Press {kbd}`Ctrl R` and tick `y`.

The output rises after the step, with the time constant `T`.

## Export the station

1. Press {kbd}`Ctrl E`.
2. Under **For Paperboat**, choose **Station**.
3. Keep the path `stations/lag.pst` and export.

Articula builds the module and writes the station file. The first build takes the longest.

## Run it in Simplicial

1. Open the notch's **⋯** menu.
2. Choose **Start in Simplicial**.
3. When the notch shows that the model runs in Simplicial, choose **Open in Simplicial**.

> [!note] Picture: articula-station-for-simplicial-flow
> **Shows:** the finished flow in Simplicial, with the level on a scope.
> **State:** the finished flow of this page in Simplicial, after a run: a set point, a PID, the station `tank` and a scope.
> **Crop:** Simplicial's canvas with the scope.
> **Alt:** A flow in Simplicial with a tank station, a controller and a scope.
> **Caption:** The tank from Articula, controlled in Simplicial.

> [!note] Picture: articula-station-for-simplicial-menu
> **Shows:** the notch with its ⋯ menu open.
> **State:** the model `Tank` of this page, checked; the notch open, then its **⋯** menu.
> **Crop:** the notch and its menu.
> **Alt:** The notch of the model with a menu that has Start in Simplicial.
> **Caption:** The **⋯** menu of the notch starts the model in Simplicial.

## See also

- [[guides/share/export-a-station|Export a station]]
- [[concepts/stations|Stations]]
- [[reference/export-station|Station export]]
