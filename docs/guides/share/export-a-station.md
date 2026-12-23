# Export a station

Do this to run a model as a block in a Simplicial flow. You need Simplicial and podman or docker.

> [!note] Picture: articula-export-a-station-dialog
> **Shows:** the export dialog on Station.
> **State:** the model `Tank` of the tutorial *Control a model in Simplicial*; {kbd}`Ctrl E`; **Station**.
> **Crop:** the dialog.
> **Alt:** The export dialog with the station's file and the parameters it keeps.
> **Caption:** The station goes to the folder `stations`.

## Steps

1. Open the model. Only a model or a block can be a station.
2. Choose its inputs, outputs and Paperboat parameters ([[guides/write/choose-the-interface|how]]).
3. Press {kbd}`Ctrl E`.
4. Under **For Paperboat**, choose **Station**.
5. Check the path, by default `stations/<model>.pst`.
6. Export.


## What you see

The file is written and a notification says so. Notes in it say what the export changed or left out.

## Variations

- **Linear station:** choose **Linear station** to export the model linearised at an operating point.
- **Try it first:** the notch's **⋯** menu has **Start in Simplicial**, **Open in Simplicial**, **Restart the station** and **Stop the station**. It builds in a temporary folder and writes nothing of yours.
- **An old station:** `articula export --from-pst old.pst` exports it again from the Modelica inside it.

## If it doesn't work

- The model has something a station cannot take: the message names it. See [[reference/export-station#what-a-station-cannot-take|What a station cannot take]].
- The module cannot be built: install podman or docker.
- "Simplicial isn't installed": `paperboat app install simplicial`.

## See also

- [[reference/export-station|Station export]]
- [[concepts/stations|Stations]]
- [[with-other-apps|With other apps]]
