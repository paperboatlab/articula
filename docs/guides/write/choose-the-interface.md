# Choose inputs and outputs

Another program sees your model as a block: pins at its sides, a few properties, and nothing of what is inside. This page shows how you choose the pins and the properties. Do it before you [[guides/share/export-a-station|export a station]] or an [[guides/share/export-an-fmu|FMU]].

> [!note] Picture: articula-choose-the-interface-sheet
> **Shows:** the variables of a tank, with its input and output.
> **State:** the model `Tank` of the tutorial *Control a model in Simplicial*; {kbd}`Alt V`; the tab **variables**.
> **Crop:** the sheet.
> **Place:** Also in `reference/interface.md`, section *Variables sheet*, after its first paragraph.
> **Alt:** A list of the variables of a tank, with its entry points.
> **Caption:** The Variables sheet lists what the model declares. Inputs and outputs are under **Entry points**.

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

{kbd}`Alt V` opens the Variables sheet, which lists the variables of the model with their types and values. Those that the model inherits stand there too; you change them in the class they come from. The inputs and outputs are under **Entry points**, each with a key that removes it.

The names of parameters are what other people will see, so make them clear before you export. Click the name in the sheet and type another one: the equations, the start values and the texts of the icon follow, and the unit, the description and the value stay.

## Choose the properties

> [!note] Picture: articula-choose-the-interface-pins
> **Shows:** the block that Paperboat shows for the tank, with its pins.
> **State:** the same model; the tab **paperboat**; `A` passed through, `k` off.
> **Crop:** the sheet.
> **Alt:** The block of a tank with an input at the left and an output at the right, and a list of its parameters.
> **Caption:** The block as Simplicial draws it. Each pin has a side and a position.

The tab **paperboat** of the sheet lists the parameters with a key at the right of each. **passthrough** makes the parameter a property: whoever uses the station can change `A` without Articula. **off** keeps the value inside the model; in the text, the parameter becomes `protected`. Public parameters that the model inherits become properties too, though this list leaves them out.

Pass on what describes the thing, such as its size or its mass. Keep what holds only together with the equations, such as a factor you fitted.

## Place the pins

Under **Paperboat block** you see the block as others see it. Each pin has a side and a position along it, from 0 to 100. Choose them so that flows run from left to right, and press **Save pins**. The places are kept in the model's icon, so the class looks the same on your own diagrams.

## Troubleshooting

| Problem | Cause and fix |
| --- | --- |
| *No pins yet* | The model has no input and no output. Add one first. |
| A variable has a dash instead of a key | Only parameters can become properties. To give out the value of a variable, declare a `RealOutput` for it. |
| The sheet has no tab **paperboat** | The class can't be exported, for example a connector or a package. |

## See also

- **Topics:** [[guides/share/export-a-station|Export a station]], [[guides/write/draw-an-icon|Draw an icon]]
- **Concepts:** [[concepts/stations|Stations]]
- **Reference:** [[reference/export-station|Station export]]
