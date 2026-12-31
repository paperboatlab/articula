# Runs

A run turns the equations of a model into curves. This page explains the steps in between. They tell you why the first run takes longer than the next one, and which changes make Articula start over.

## From equations to curves

![[diagrams/runs-1.diagram.svg]]

*The program is kept. When only values change, the next run starts from there.*

1. OpenModelica opens up all parts and wires and writes down one list of equations, the [[guides/see-results/read-the-flat-model|flat model]].
2. It sorts them, solves what it can by algebra, and writes the rest as a program in C, which is compiled.
3. The program runs. A **solver** starts from the start values and goes forward in time, step by step, until the stop time.
4. The values of all variables go into a result, and Articula plots the ones you ticked.

The steps before the solver take most of the time. For the example *05 Double pendulum* with its 1302 equations, translating and compiling took two seconds on one computer, and the solver a tenth of a second.

## Steps of the solver

The solver chooses its steps itself. Where a curve bends sharply it takes small ones, on a smooth part large ones, so that the error stays below the **tolerance** you give. The points you see in a plot are another thing: the result has 500 intervals, unless you or the model say otherwise, however many steps the solver took.

An **event** is a moment at which something jumps: a ball hits the floor, a switch closes, a step begins. The solver finds the moment, stops there, applies the change and starts anew. That is why a jump in a curve is sharp, and why many events make a run slow.

[[guides/run/set-up-a-simulation|Set up a simulation]] shows how to choose the solver, the tolerance and the intervals, with the difference they make.

## Run again

A program that is built takes other parameter values without being built again. So **Re-simulate** starts at once, and you can try one value after another. The program has to be built again when you change

- the model itself, its text or its diagram,
- the start or stop time, the number of intervals or the tolerance,
- the signal at an input,
- what the result holds.

Articula finds out by itself which of the two is needed.

## What is kept

Articula keeps the newest 20 runs of a model until you open another folder or close Articula, each with its curves and the values that were changed for it. A run that you pin stays with the folder, as a results file (`.pbr`) that the other Paperboat apps open too. No run is part of the model's file. [[guides/see-results/compare-runs|Compare runs]] shows how to work with them, and [[guides/share/export-results|Export results]] how to take the numbers elsewhere.

The same model with the same setup gives the same curves again. For this, the setup can be kept in the model: with **Keep in the model** on, the stop time, the tolerance and the solver are written into its text, and everybody who opens the file runs it in the same way.

## See also

- **Topics:** [[guides/run/simulate|Simulate a model]], [[guides/see-results/compare-runs|Compare runs]], [[guides/run/change-parameters|Run again with other values]], [[guides/run/fix-a-stopped-run|Fix a stopped run]]
- **Concepts:** [[concepts/openmodelica|OpenModelica and Articula]]
- **Reference:** [[reference/simulation-settings|Simulation settings]]
