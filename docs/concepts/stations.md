# Stations

Simplicial runs *flows*, block diagrams of controllers, signals and plots. What they act on, the motor or the tank, is called a *station*. When you export a model as a station, your model becomes that thing. This page explains what is in the file and what follows from it.

## From a model to a station

![[diagrams/stations-1.diagram.svg]]

*Articula writes the equations as a program. The program is packed into one file, which Simplicial runs.*

OpenModelica first brings the equations into an order in which they can be computed one after the other. Articula writes them as C++, and Paperboat compiles that to WebAssembly, a kind of program that runs in the same way on every computer. The result is one file with the ending `.pst`. It also holds the Modelica text, so the model can be got back from it.

Whoever opens the file needs Simplicial and nothing more.

## What Simplicial sees of the model

| In the model | In Simplicial |
| --- | --- |
| `RealInput` | An input of the block |
| `RealOutput` | An output of the block |
| A public parameter. You untick those to keep back when you [[guides/share/export-a-station#choose-what-simplicial-may-change\|export]] | A property of the thing, to be changed in Simplicial |
| A value that the model sets on a part, such as `motor.R` | A property too |
| The start value of a state, such as `h(start = 0)` | A property too: `h_start` |
| The wired pins of a board | Ports of the block with the pins' names, each an input or an output |
| The bodies of a `MultiBody` model | The scene, drawn in 3D |
| Everything else | Not visible |

[[guides/write/choose-the-interface|Choose inputs and outputs]] shows how you decide this. An `assert` of the model keeps its meaning: when its condition no longer holds, the run ends in Simplicial too, with the message of the model.

During a run, Simplicial's solver takes the steps, for your model and for the blocks around it together. So a fast controller and a slow tank fit each other without a fixed step between them.

## The start

A station is made before anything has reached its inputs, so it is made with every input at zero. As a run starts, it takes what is wired to them, and solves again the initial equations that read an input, as for a tank that starts *in balance* with its inflow. Two things can differ from OpenModelica. The sample at t = 0 can still be the one for inputs at zero. And in a flow with Step blocks the initial equations keep every input at zero.

## What can't be a station

A few parts of Modelica have no place in such a program, for example a delay, a clock, or a table that is read from a file. The export names what it finds: [[reference/export-station#what-a-station-cannot-take|What a station cannot take]].

## Two relatives

A **linear station** is the model close to one operating point: a block with the matrices A, B, C and D. It is right when you want to check the design of a controller against the model it was made for.

An **FMU** is a model for programs outside Paperboat. It holds a program for one kind of computer, and Simplicial doesn't run it. [[guides/share/export-an-fmu|Export an FMU]] tells when to use one.

## See also

- **Tutorials:** [[tutorials/station-for-simplicial|Control a model in Simplicial]]
- **Topics:** [[guides/share/export-a-station|Export a station]]
- **Reference:** [[reference/export-station|Station export]]
- **Simplicial:** [Flows and stations](pb:simplicial/concepts/flows-and-stations)
