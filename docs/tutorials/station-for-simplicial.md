# A model as a Simplicial station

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

> [!note] Screenshot placeholder: articula-station-for-simplicial-menu
> **Shows:** the notch with its ⋯ menu open.
> **State:** `Lag` open, checked and balanced, station started.
> **Label:** 1 Export station; 2 Restart the station; 3 Open in Simplicial; 4 Stop the station.
> **Crop:** the notch and the menu. Light and dark.

## See also

- [[guides/share/export-a-station|Export a station]]
- [[concepts/stations|Stations]]
- [[reference/export-station|Station export]]
