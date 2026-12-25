# Getting started with Articula

Articula is the Paperboat app for physical modelling. You write the equations of a system or draw it from ready parts, and Articula simulates it and plots what it does.

On this page you write a model of a cup of coffee that cools down, run it, try a better cup and save the result. It takes about ten minutes, and the first start of OpenModelica takes a few more.

> [!note] Picture: articula-getting-started-window
> **Shows:** the whole window with an electric circuit: its diagram in the middle, the voltage of the capacitor at the right.
> **State:** a folder `circuits` with the finished model `RC` of the tutorial *Build an RC circuit from parts* (`V1.V` 5, `R1.R` 1k, `C1.C` 1m), open in the **Diagram** view, fitted; run once to 5 s; `C1.v` ticked, nothing else; nothing selected; Source and Simulate on **Both** with **Flat model**.
> **Labels:** 1 menu bar, 2 the folder, 3 Files and Library, 4 the views, 5 the model, 6 the notch, 7 Source and Simulate, 8 the keys at the right end of the bar (Check, Console, OpenModelica, messages, panels).
> **Crop:** whole window.
> **Place:** Also in `reference/interface.md`, section *The window*, after its first paragraph.
> **Alt:** The Articula window with the diagram of an electric circuit and a plot of a voltage.
> **Caption:** An electric circuit after a run: its parts in the middle, the voltage of its capacitor at the right.

## The Articula window

The numbers are those in the picture.

1. **Menu bar.** Every command, with its key.
2. **Folder.** The folder or hub you work in. A hub is a folder that all Paperboat apps can open. Click it to open another one.
3. **Files** and **Library.** The models of your folder, and the ready parts to build with.
4. **Views.** The same model as a diagram, as an icon or as text. A model of moving bodies also has a 3D view.
5. **Model.** The model you work on, here an electric circuit.
6. **Notch.** The small panel at the foot of the model. It says whether the model is complete, and opens when you point at it.
7. **Source and Simulate.** The equations of the whole model, and the plots of its runs.
8. **Keys.** Check the model, open the Console with its messages, see how OpenModelica runs, look at the last notifications, and show or hide panels.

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

> [!note] Picture: articula-getting-started-text
> **Shows:** the model of this page as text, with *balanced* in the notch below it.
> **State:** a folder `models` with the model `Coffee` of this page, typed, saved and checked with {kbd}`Ctrl Shift C`; the **Text** view; no error.
> **Crop:** the middle of the window: tabs, text and notch.
> **Alt:** A short Modelica model in the Text view, and a notch that says balanced.
> **Caption:** The model as text. The notch at its foot says that it has as many equations as unknowns.

## Run it

1. Point at the notch at the foot of the model. It opens.
2. Type `3600` in the **stop** field, for one hour, and press {kbd}`Enter`.

OpenModelica turns the model into a program and runs it. When it is done, the plot at the right shows `T` falling from 90 °C towards 20 °C. After ten minutes, which is `tau`, it is down to 45.8 °C.

## Change it and run it again

A thermos cup loses its heat three times more slowly.

1. In the list below the plot, under **Parameters**, click `tau` (2) and change its value to `1800`.
2. Press **Re-simulate** in the notch.

The program is built already, so the second run takes a moment. The plot shows both cups: the new run solid, the one before dashed (1). In the thermos cup the coffee still has 70 °C after ten minutes.

> [!note] Picture: articula-getting-started-result
> **Shows:** two cooling curves in one plot, and the parameters under it.
> **State:** the model `Coffee` of this page run to 3600 s, then `tau` set to 1800 under **Parameters** and **Re-simulate** pressed; `T` ticked; the panel on **Plots**.
> **Labels:** 1 the two runs, 2 the parameter `tau`, 3 the **CSV** key.
> **Crop:** the Simulate panel.
> **Alt:** A plot with two falling curves, the earlier one dashed, and a list of parameters below it.
> **Caption:** The solid curve is the thermos cup, the dashed one the run before.

To make the new value part of the model, click `tau` again and press **Keep in model**.

## Save the result

- Press {kbd}`Ctrl S` to save the model. It is one text file, `Coffee.mo`, in your folder.
- Press **CSV** above the plot (3) to save the curves as a table that a spreadsheet, Julia or Python can read.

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
