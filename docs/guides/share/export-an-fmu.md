# Export an FMU

Do this to use the model in another tool that reads the Functional Mock-up Interface.

## Steps

1. Open the model.
2. Press {kbd}`Ctrl E` and choose **FMU**.
3. Choose FMI **2.0** or **3.0**.
4. Choose **Co-simulation** or **Model exchange**. For co-simulation, choose the solver.
5. Export.

## What you see

`out/<model>.fmu` in the model's folder.

## Variations

- **Load it in Julia:** `using FMI`, then `fmu = loadFMU("…")`.

## If it doesn't work

- The FMU is built for this computer only.
- A station is not an FMU: to run in Simplicial, export a station.

## See also

- [[reference/export-fmu|FMU export]]
