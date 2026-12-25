# Export a station

Export a station to run your model in Simplicial. There it is a block with your inputs and outputs. You wire a controller to it, and the two run together. The file holds the equations as a finished program, so whoever runs the flow needs neither Articula nor OpenModelica.

The example is the tank of [[guides/write/choose-the-interface|Choose inputs and outputs]]: a flow `q_in` goes in, the level `h` comes out.

> [!note] Picture: articula-export-a-station-dialog
> **Shows:** the export dialog on Station.
> **State:** the model `Tank` of the tutorial *Control a model in Simplicial*; {kbd}`Ctrl E`; **Station**.
> **Crop:** the dialog.
> **Place:** Also in `reference/interface.md`, section *Export and import*, after its first paragraph.
> **Alt:** The export dialog with the station's file and the parameters it keeps.
> **Caption:** The station goes to the folder `stations`.

## Export the file

1. Open the model and press {kbd}`Ctrl E`.
2. Choose **Station** under **For Paperboat**.
3. Press **Export station**.

Articula translates the equations to C++ and has them built in a container, which takes a minute or two the first time. Then a message names the file, `stations/tank.pst` in your folder. **Stop** in the dialog ends an export that you don't want to wait for.

To open it, click the file in **Files** and press **Open in Simplicial**. The window turns into Simplicial, in the same folder. There, press **New blank flow**. The flow starts with a test that is ready to run: a Step on the input `q_in`, the tank, and a Graph of its level `h`.

The parameters `A` and `k` are properties of the tank on the Station page, and so is `h_start`, the level at the start. You can change them there without a new export. [[tutorials/station-for-simplicial|Control a model in Simplicial]] goes on from here and builds a controller around the tank.

## Try it while you work on the model

A first try needs no file. Open the **⋮** menu of the notch at the foot of the model and choose **Start in Simplicial**. Articula builds the station in a temporary folder, which takes about a minute, and opens it in Simplicial when it runs. After a change in the model, **Restart the station** builds it again. **Stop the station** ends it.

## Export a linear station

**Linear station** in the same dialog exports the model as it behaves close to one operating point, as a block with the matrices A, B, C and D. Its inputs and outputs are counted from their values at that point. Run the same controller with both, and you see how far a design for the linear model holds on the real one. [[guides/share/export-a-linear-model|Export a linear model]] explains the operating point.

## Export again

After a change in the model, export to the same file and confirm that it may be replaced. Flows that use the station go on working while its name, its parameters and its inputs and outputs stay the same.

If you have a station but no longer its model, this command makes the station again from the Modelica text inside it and keeps the old one as `tank.old.pst`:

```sh
articula export --from-pst tank.pst
```

## Troubleshooting

| Problem | Cause and fix |
| --- | --- |
| *… can't be a station yet: …* | The model uses something that has no place in a station, for example a `delay`, or a table that is read from a file. The message names it, and [[reference/export-station#what-a-station-cannot-take\|What a station cannot take]] has the whole list. |
| **Station** is grey: *add a public parameter or an input/output first* | The model has nothing that a flow could use. [[guides/write/choose-the-interface\|Choose inputs and outputs]] shows how to add them. |
| **Station** is grey: *only a model or a block can be exported to Paperboat* | You have a package, a connector or a function open. Open the model. |
| *the station isn't packed: …* | The build failed, and the message says why. It runs in a container, so Podman or Docker must be installed. |
| *Simplicial isn't installed* | Install it from the **Apps** page of the Launcher. |

## See also

- **Tutorials:** [[tutorials/station-for-simplicial|Control a model in Simplicial]]
- **Topics:** [[guides/write/choose-the-interface|Choose inputs and outputs]], [[guides/share/export-an-fmu|Export an FMU]]
- **Concepts:** [[concepts/stations|Stations]]
- **Reference:** [[reference/export-station|Station export]]
