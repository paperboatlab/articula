# Choose inputs and outputs

Another program sees your model as a block: pins at its sides, a few properties, and nothing of what is inside. This page shows how you choose the pins and the properties. Do it before you [[guides/share/export-a-station|export a station]] or an [[guides/share/export-an-fmu|FMU]].

![A list of the parameters, the input, the output and the components of a tank.](../../shots/articula-choose-the-interface-sheet-light.webp)

***Variables** lists what the model declares, with its inputs and outputs.*

## What becomes what

This tank has one of each:

```modelica
model Tank "A tank with a pump and a drain"
  parameter Real A = 0.5 "Area of the base in m2";
  parameter Real k = 0.01 "Size of the drain";
  Modelica.Blocks.Interfaces.RealInput q_in "Flow from the pump in m3/s";
  Modelica.Blocks.Interfaces.RealOutput h(start = 0, fixed = true) "Level in m";
equation
  A * der(h) = q_in - k * sqrt(max(h, 0));
end Tank;
```

| In the model | From outside |
| --- | --- |
| A `RealInput`, here `q_in` | A pin that takes a value at each moment of the run |
| A `RealOutput`, here `h` | A pin that gives one |
| A public parameter, here `A` and `k` | A property with its value and its description, set before the run |
| A protected parameter, and every other variable | Not visible |

## Add an input or an output

In the text, declare it as above. On the diagram, click a part and look under **Ports** in its popover. A signal has the key **+ Input** or **+ Probe**, which puts a connector on the model and wires it to the part. In the example *04 DC motor*, **+ Probe** at the port `w` of the speed sensor writes two lines:

```modelica
  Modelica.Blocks.Interfaces.RealOutput w;
equation
  connect(speed.w, w);
```

A pin of a circuit or a flange isn't a signal. Place a sensor on it first, and probe the sensor.

You can also place a connector yourself, and it is a port of your model. Drag one from **Interfaces** in the Library onto the diagram, such as `RealInput` or `Flange_a`, or find it with {kbd}`Ctrl K`. Its side on the icon follows its place on the diagram: on an empty one, a connector that you drop at the left stands at the left of the icon. To move it to another side, choose one under **Connectors** in the **Icon** view, as in [[guides/write/draw-an-icon|Draw an icon]].

{kbd}`Alt V` opens the **Variables** side of the right panel. It lists what the model declares under **Parameters**, **Inputs**, **Outputs** and **Variables**, and below them the variables of its parts under **Components**. What the model inherits stands there too, with the class that it comes from. You change it in that class.

The names of parameters are what other people will see, so make them clear before you export. Click the row of a parameter and type another name: the equations, the start values and the texts of the icon follow, and the unit, the description and the value stay. The **×** in the open row takes the parameter out of the model, and the row of an input or an output has one too.

## Choose the properties and place the pins

You do both in the dialog that exports the station: press {kbd}`Ctrl E` and choose **Station**.

![Two ticked parameters beside the plate of a block with a pin at the left and one at the right.](../../shots/articula-choose-the-interface-pins-light.webp)

*The ticks choose the settings of the block, and the plate shows where its pins are.*

Under **Settings in Simplicial**, a ticked parameter is a property: whoever uses the station can change `A` without Articula. Untick one to keep its value inside the model. In the text, the parameter becomes `protected`.

Pass on what describes the thing, such as its size or its mass. Keep what holds only together with the equations, such as a factor you fitted.

Under **Block** you see the block with its pins. Drag a pin along its edge or onto another one, or select it and use the arrow keys. Choose the sides so that flows run from left to right. The places are kept in the icon of the model, so the class looks the same on your own diagrams.

Both are written into the model as you set them, and {kbd}`Ctrl Z` takes a change back. You can close the dialog without exporting anything.

## Troubleshooting

| Problem | Cause and fix |
| --- | --- |
| *No pins: the model has no input or output.* | Add an input or an output first. |
| A tick can't be changed | The parameter comes from a class that the model extends. Change it in that class. |
| A variable has no tick | Only parameters can become properties. To give out the value of a variable, declare a `RealOutput` for it. |

## See also

- **Topics:** [[guides/share/export-a-station|Export a station]], [[guides/write/draw-an-icon|Draw an icon]]
- **Concepts:** [[concepts/stations|Stations]]
- **Reference:** [[reference/export-station|Station export]]
