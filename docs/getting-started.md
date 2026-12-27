# Getting started with Articula

Articula is the Paperboat app for physical modelling. You write the equations of a system or draw it from ready parts, and Articula simulates it and plots what it does.

On this page you write a model of a cup of coffee that cools down, run it, try a better cup and save the result. It takes about ten minutes, and the first start of OpenModelica takes a few more.

![The Articula window with the diagram of an electric circuit, a plot of a voltage beside it and the card of a run.](shots/articula-getting-started-window-light.webp)

*An electric circuit after a run: its parts in the middle, the voltage of its capacitor in a figure, and the card of the run at the right.*

## The Articula window

The numbers are those in the picture.

1. **Menu bar.** Every command, with its key.
2. **Folder.** The folder or hub you work in. A hub is a folder that all Paperboat apps can open. Click it to open another one.
3. **Files** and **Library.** The models of your folder, and the ready parts to build with.
4. **Views.** The same model as a diagram, as an icon or as text. A model of moving bodies also has a 3D view.
5. **Model.** The model you work on, here an electric circuit.
6. **Notch.** The small panel at the foot of the model. It says whether the model is complete, and opens when you point at it.
7. **Simulate** and **Variables.** The two sides of the right panel. **Simulate** holds what the next run takes and the runs of the model, each on a card. **Variables** lists what the model declares. The figure of a run opens between this panel and the diagram.
8. **Keys.** Check the model, open the Console with its messages, see how OpenModelica runs, look at the last notifications, open the [[guides/see-results/build-a-board|Board]] and show or hide panels.

## Before you start

You need two things:

- **Paperboat with Articula.** Paperboat's guide shows how to [install it and add an app](pb:paperboat/getting-started).
- **OpenModelica**, the program that solves the equations. Paperboat runs it in a container and downloads it at the first start, if Podman or Docker is on the computer. [[guides/run/set-up-openmodelica|Set up OpenModelica]] has the other ways.

## Make a model

1. Open Articula from the Launcher.
2. Choose **Open folder…** and pick an empty folder, for example `models`.
3. Press {kbd}`Ctrl N`, type `Coffee` as the name and press **Create**.
4. Choose **Text** at the top right of the model.
5. Replace the text with this and press {kbd}`Ctrl S`:

```modelica
model Coffee "A cup of coffee cools down to the temperature of the room"
  parameter Real T_room = 20 "Temperature of the room in °C";
  parameter Real tau = 600 "Time constant of the cup in s";
  Real T(start = 90, fixed = true) "Temperature of the coffee in °C";
equation
  der(T) = (T_room - T) / tau;
end Coffee;
```

This is Modelica, the language Articula models are written in. The model has two **parameters**, numbers that stay the same during a run, and one **variable**, `T`, which starts at 90. Below `equation` stands the physics: the temperature changes with the rate `der(T)`, fast while the coffee is much hotter than the room and slower as it comes near.

![A short Modelica model in the Text view, and a notch that says balanced.](shots/articula-getting-started-text-light.webp)

*The model as text. The notch at its foot says that it has as many equations as unknowns.*

## Run it

1. Point at the notch at the foot of the model. It opens.
2. Type `3600` in the **stop** field, for one hour, and press {kbd}`Enter`.

OpenModelica turns the model into a program and runs it. When it is done, a card for *Run 1* stands in the **Simulate** panel at the right, and its figure opens beside the model. It shows `T` falling from 90 °C towards 20 °C. After ten minutes, which is `tau`, it is down to 45.8 °C.

## Change it and run it again

A thermos cup loses its heat three times more slowly.

1. In the **Simulate** panel, click the value of `tau` under **Parameters** (2), type `1800` and press {kbd}`Enter`.
2. Press **Re-simulate** in the notch.
3. Tick the card of *Run 1* (1).

The program is built already, so the second run takes a moment. Its figure opens alone, and with the tick it shows both cups, each in its own colour, below a table of the two values of `tau`. In the thermos cup the coffee still has 70 °C after ten minutes.

![A figure with two falling curves in two colours, a table of the values of tau, the parameters and two run cards.](shots/articula-getting-started-result-light.webp)

*The two cups in one figure. In the thermos cup the coffee stays warm longer.*

To make the new value part of the model, right-click the row `tau` and choose **Keep in model**.

## Save the result

- Press {kbd}`Ctrl S` to save the model. It is one text file, `Coffee.mo`, in your folder.
- Press **Save the plotted curves (CSV)** at the head of the figure (3) to save the curves as a table that a spreadsheet, Julia or Python can read.

## Next steps

| To | Read |
| --- | --- |
| Build a model from ready parts | [[tutorials/rc-circuit\|Build an RC circuit from parts]] |
| Understand what a model is made of | [[concepts/models-and-text\|Models and text]] |
| See more finished models | [[tutorials/index\|Tutorials and examples]] |
| Use a model outside Articula | [[guides/share/index\|Export and share models]] |

## Contents

### Introduction

```toctree
[[index]]
[[tutorials/index]]
[[concepts/index]]
```

### Topics

```toctree
[[guides/write/index]]
[[guides/run/index]]
[[guides/see-results/index]]
[[guides/organise/index]]
[[guides/share/index]]
[[with-other-apps]]
```

### Reference

```toctree
[[reference/interface]]
[[reference/shortcuts]]
[[reference/commands]]
[[reference/settings]]
[[reference/simulation-settings]]
[[reference/modelica-support]]
[[reference/results]]
[[reference/export-station]]
[[reference/export-fmu]]
[[reference/export-linear-model]]
[[reference/export-equations]]
[[reference/formats]]
[[reference/messages]]
[[troubleshooting]]
[[release-notes]]
```

### For developers

```toctree
[[technical/index]]
```
