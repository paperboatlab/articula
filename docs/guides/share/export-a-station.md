# Export a station

Export a station to run your model in Simplicial. There it is a block with your inputs and outputs. You wire a controller to it, and the two run together. The file holds the equations as a finished program, so whoever runs the flow needs neither Articula nor OpenModelica. A flow gives an input one value in a clock step, so the station doesn't see an input that changes and changes back within one step.

The example is the tank of [[guides/write/choose-the-interface|Choose inputs and outputs]]: a flow `q_in` goes in, the level `h` comes out.

![The export dialog with the station chosen: ticks for its settings, the plate of its block and the file it goes to.](../../shots/articula-export-a-station-dialog-light.webp)

*The station goes to the folder `stations`.*

## Export the file

1. Open the model and press {kbd}`Ctrl E`.
2. Choose **Station** under **For Paperboat**.
3. Look at **Settings in Simplicial** and **Block**, which the next two sections describe.
4. Press **Export station**.

Articula translates the equations to C++ and has them built in a container. For the tank this takes about ten seconds on a computer with 20 cores, and longer for a large model or one with moving bodies. The very first export on a computer also downloads the image that builds stations, which takes some minutes. [[guides/see-results/shape-from-a-file|Shapes from files]] go into the station too. Then a message names the file, `stations/tank.pst` in your folder, and says which parameters of the model [[reference/export-station#what-arrives-in-simplicial|became no property]], if there are any. **Stop** in the dialog ends an export that you don't want to wait for.

To open it, click the file in **Files** and press **Open in Simplicial**. The window turns into Simplicial, in the same folder. There, press **New blank flow**. The flow starts with a test that is ready to run: a Step on the input `q_in`, the tank, and a Graph of its level `h`.

The parameters `A` and `k` are properties of the tank on the Station page, and so is `h_start`, the level at the start. You can change them there without a new export. [[tutorials/station-for-simplicial|Control a model in Simplicial]] goes on from here and builds a controller around the tank.

## Choose what Simplicial may change

**Settings in Simplicial** lists every setting that the station gets, each with its value: the parameters of the model, and after them what the model sets on its parts, as in `motor(R = 20.8)`, under the name `motor.R`. A ticked one is a property of the station, which whoever runs the flow can change. Untick a parameter of the model that has to keep its value, and Articula moves it into the `protected` part of the model.

Some ticks are grey, and pointing at the row says why. A setting of a part is changed on the part, and a parameter that the model has from a class it extends is changed in that class.

## Place the pins

**Block** shows the block with its pins: the inputs on the left and the outputs on the right, unless the icon of the model says otherwise. Drag a pin along its edge or onto another one. With the keyboard, select the pin and use the arrow keys. A pin that the model inherits stays where the class that declares it has put it.

Both the ticks and the places of the pins are written into the model as you set them, so they are there for every later export. {kbd}`Ctrl Z` takes a change back. An example shows them and can't be changed.

## Export a model with a board

A model with a board, such as the Arduino Uno of the package `arduino`, becomes a station whose block has the board's pins: a port for each pin that is in use, under the board's name for it, as an input or an output. **Block** names them, for example *From the board: D9 in; D2 out*. In Simplicial you wire your flow straight to these ports, with no pin block between: [Try a flow against a model](pb:simplicial/guides/run/try-against-a-model).

Whether a wired pin is an input or an output follows from what it does, which you choose on the board's card: [[guides/run/drive-inputs#try-a-boards-pins|Try a board's pins]], where you also run them without a station. [[reference/export-station#a-model-with-a-board|Station export]] lists the ports and says how the block looks.

## Try it while you work on the model

A first try needs no file. Open the **⋮** menu of the notch at the foot of the model and choose **Start in Simplicial**. Articula builds the station in a temporary folder and opens it in Simplicial when it runs. After a change in the model, **Restart the station** builds it again. **Stop the station** ends it.

## Export a linear station

**Linear station** in the same dialog exports the model as it behaves close to one operating point, as a block with the matrices A, B, C and D. Its inputs and outputs are counted from their values at that point. Run the same controller with both, and you see how far a design for the linear model holds on the real one. [[guides/share/export-a-linear-model|Export a linear model]] explains the operating point.

## Export again

After a change in the model, export to the same file and confirm that it may be replaced. Flows that use the station go on working while its name, its parameters and its inputs and outputs stay the same.

A station of a model with a board that has two ports for a wired pin, such as `D9` and `D9_read`, and no pins, goes on running as it is. Export it again to get the pins on its block: each wired pin is then one port, so wire your flows to that one.

When only values, names or the icon have changed, the program of the station is the same, and nothing is built. The tank is done again in about three seconds. A model with moving bodies takes longer, because OpenModelica has more to work out before Articula can tell.

If you have a station but no longer its model, this command makes the station again from the Modelica text inside it and keeps the old one as `tank.old.pst`:

```sh
articula export --from-pst tank.pst
```

A station keeps the program that it was built with, also when Articula is updated. A station from an older Articula can have faults where the model has events: a sawtooth stops after its first tooth, a counter or a PWM clock stands still, or a condition on an input keeps the value that it had at the start. An initial equation that reads an input can see 0, whatever the input is. Export such a station again, and its program is built anew. Runs in Articula don't have these faults.

## Troubleshooting

| Problem | Cause and fix |
| --- | --- |
| *… can't be a station yet: …* | The model uses something that has no place in a station, for example a `delay`, or a table that is read from a file. The message names it, and [[reference/export-station#what-a-station-cannot-take\|What a station cannot take]] has the whole list. |
| The block in Simplicial has no pins | The model has no input and no output. [[guides/write/choose-the-interface\|Choose inputs and outputs]] shows how to add them. |
| **Station** is grey: *only a model or a block can be exported to Paperboat* | You have a package, a connector or a function open. Open the model. |
| *the station isn't packed: …* | The build failed, and the message says why. It runs in a container, so Podman or Docker must be installed. |
| A sawtooth stops after its first tooth, a counter or a PWM clock stands still, or a condition on an input keeps its first value | The station holds a program from an older Articula. [[guides/share/export-a-station#export-again\|Export it again]]. |
| The block of a station with a board has `D9` and `D9_read` and no pins, or Simplicial says *export this station again …* | The station was exported by an older Articula. [[guides/share/export-a-station#export-again\|Export it again]]. |
| *Simplicial isn't installed* | Install it from the **Apps** page of the Launcher. |
| *can't read model.json beside descriptor.toml…* | The program that runs the station is too old for it. Update Simplicial or Julix on the **Apps** page of the Launcher. |

## See also

- **Tutorials:** [[tutorials/station-for-simplicial|Control a model in Simplicial]]
- **Topics:** [[guides/write/choose-the-interface|Choose inputs and outputs]], [[guides/share/export-an-fmu|Export an FMU]]
- **Concepts:** [[concepts/stations|Stations]]
- **Reference:** [[reference/export-station|Station export]]
