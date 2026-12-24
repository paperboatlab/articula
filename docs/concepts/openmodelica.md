# OpenModelica and Articula

Articula draws, writes and plots. The mathematics is done by OpenModelica, a free program for Modelica that universities and companies develop together. This page explains who does what, and why Articula sometimes asks before it lets OpenModelica read a folder.

## Who does what

![[diagrams/openmodelica-1.diagram.svg]]

*You work in Articula. It asks OpenModelica about the model and shows the answers.*

Each time you open, change, check or run a model, Articula passes the question on to OpenModelica's compiler, `omc`. So the check while you write, the run and every export come from the same program and agree with each other. It is also why the first start takes a while: OpenModelica is downloaded once, and it reads the standard library when a folder is opened.

Your models don't depend on Articula. They are Modelica files, and OpenModelica gives the same results for them from its own editor, OMEdit, or from a script.

## Where it runs

Paperboat runs OpenModelica in a container, a closed box with its own system files. You don't have to install compilers or fit versions to each other, and it behaves the same on every computer. In the box it sees the folder or hub that is open and your libraries, and nothing else. When you open a model from another folder, Articula switches to that folder.

If OpenModelica stops, Articula starts it again and loads your models as they were. The key at the right end of the bar shows its state. [[guides/run/set-up-openmodelica|Set up OpenModelica]] has the other ways to run it, and [Runtimes](pb:paperboat/concepts/runtimes) in the Paperboat guide explains containers.

## Code inside a model

Most models are only equations. But a Modelica class can also call a function written in C, and there are functions that write files or start programs. OpenModelica may run such code when it does no more than read or check the model. A folder that you got from somebody else could use this.

So Articula looks through the text first. If it finds something that could run a program, OpenModelica doesn't evaluate it, and a line above the model says *This folder has code that can run a program*, with the class and the function. Until you decide, the diagram is drawn from the text alone, without the values that OpenModelica would compute.

- **Show code** opens the place, so that you can read it.
- **Allow** says that you trust it. The permission is for this code as it is now, on this computer. If a file changes, Articula asks again.

A simulation or an export that you start yourself runs the code too. Do that only with a folder you trust.

## See also

- **Topics:** [[guides/run/set-up-openmodelica|Set up OpenModelica]], [[guides/run/check-a-model|Check a model]]
- **Concepts:** [[concepts/runs|Runs]], [[concepts/libraries|Libraries]]
- **Reference:** [[troubleshooting|Troubleshooting]]
