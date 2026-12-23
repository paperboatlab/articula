# Models and text

An Articula model is a text. It is written in Modelica, a language for physical systems, and the diagram, the icon and the 3D view are other ways to look at the same text. This page explains what stands in it, with a cup of coffee as the example.

## A model is a set of equations

Hot coffee cools down faster the hotter it is. With the temperature of the room and a time constant τ, the law is

$$\tau \, \dot T = T_{\text{room}} - T$$

As a model it reads:

```modelica
model Coffee "A cup of coffee cools down to the temperature of the room"
  parameter Real T_room = 20 "Temperature of the room in °C";
  parameter Real tau = 600 "Time constant of the cup in s";
  Real T(start = 90, fixed = true) "Temperature of the coffee in °C";
equation
  tau * der(T) = T_room - T;
end Coffee;
```

Above the word `equation` stands what the model is about:

- A **parameter** is a number that stays the same during a run. You can change it before the next one.
- `Real T` is a **variable**. A run finds its value at every moment. `start = 90` is the value at the beginning, and `fixed = true` says that it has to be exactly that.
- The texts in quotes are for people. Articula shows them beside the names.

Below it stands what holds at every moment. `der(T)` is the derivative of `T` with respect to time.

An equation isn't an instruction. It says that both sides are equal, not that one is computed from the other. You could write `der(T) = (T_room - T) / tau` and get the same model. OpenModelica, the program that solves it, does the rearranging. So you can write a law as it stands in a textbook, and use a resistor for a given voltage as well as for a given current.

## A model can be made of parts

Nobody writes every equation again for each model. Here is the same cup, put together from three parts of the Modelica Standard Library:

> [!note] Picture: articula-models-and-text-parts
> **Shows:** a cup of coffee built from three parts.
> **State:** the model `CoffeeParts` of this page in the **Diagram** view, fitted; nothing selected.
> **Crop:** the diagram.
> **Alt:** A heat capacitor, a thermal conductor and a fixed temperature, wired in a row.
> **Caption:** The coffee, its cup and the room: three parts, two wires.

```modelica
model CoffeeParts "The same cup, made of parts from the library"
  Modelica.Thermal.HeatTransfer.Components.HeatCapacitor coffee(
    C = 1050, T(start = 363.15, fixed = true));
  Modelica.Thermal.HeatTransfer.Components.ThermalConductor cup(G = 1.75);
  Modelica.Thermal.HeatTransfer.Sources.FixedTemperature room(T = 293.15);
equation
  connect(coffee.port, cup.port_a);
  connect(cup.port_b, room.port);
end CoffeeParts;
```

A part is a model too, with parameters, variables and equations of its own. `coffee` stores heat: 1050 J for each kelvin, as much as a quarter of a litre of water. `cup` lets heat through, 1.75 W for each kelvin of difference. `room` keeps its temperature. The values in brackets are set for this one use of the part.

The time constant is no longer in the text. It follows from the parts, 1050 / 1.75 = 600 s, and the curve is the same as before:

![[data/coffee.csv]]

## What a wire says

Each wire of the diagram is a `connect` in the text. It joins two **connectors**, the places where a part can be joined. A connector for heat has two variables, a temperature `T` and a heat flow `Q_flow`, and a wire makes two equations from them:

```modelica
  coffee.port.T = cup.port_a.T;
  cup.port_a.Q_flow + coffee.port.Q_flow = 0;
```

The temperatures at both ends are equal. The heat flows into the joined places add up to zero, so what leaves the coffee goes into the cup and nothing gets lost on the way. All physical connectors work like this, with one quantity that becomes equal and one that is shared out:

| Domain | Equal at a joint | Adds up to zero |
| --- | --- | --- |
| Electrical | Voltage | Current |
| Heat | Temperature | Heat flow |
| Rotation | Angle | Torque |
| Motion along a line | Position | Force |
| Fluid | Pressure | Mass flow |

Such a wire has no direction. A signal has one: the output of a controller sets the input of a motor and isn't changed by it. Signals have connectors of their own, `RealOutput` and `RealInput`, and are drawn as in a block diagram.

## One file, several views

What you draw goes into the text as well. The place of a part stands behind it in an **annotation**, a note that changes nothing about the equations:

```modelica
  Modelica.Thermal.HeatTransfer.Components.ThermalConductor cup(G = 1.75)
    annotation(Placement(transformation(extent = {{-10, -10}, {10, 10}})));
```

So the `.mo` file is all there is. When you move a part, Articula rewrites its annotation and leaves the rest as you wrote it, with your comments and your line breaks. Other programs for Modelica, such as OMEdit, open the file, and a version control system shows line by line what changed.

If a save would lose something, for example because the text can't be read as Modelica any more, Articula refuses it and says why.

## Which one to use

Write equations when you know the law and it is short. Draw when the thing is built from known parts. Most models are both: a few small parts written as text, put together in a diagram.

## See also

- **Tutorials:** [[tutorials/rc-circuit|Build an RC circuit from parts]], [[tutorials/bouncing-ball|Write a bouncing ball]]
- **Topics:** [[guides/write/index|Write models]]
- **Concepts:** [[concepts/balance|Balanced models]] explains how many equations a model needs
- **Reference:** [[reference/modelica-support|Modelica support]]
