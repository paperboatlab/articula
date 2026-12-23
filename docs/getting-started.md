# Getting started

In about fifteen minutes you install Articula, write a first-order model, simulate it, change a parameter and save the results.

## Install

You need:

- Paperboat, which installs and starts Articula. See [Getting started (Paperboat)](pb:paperboat/getting-started).
- OpenModelica. Paperboat runs it in a container with podman or docker, or Articula uses an `omc` installed on your computer. See [[guides/run/set-up-openmodelica|Set up OpenModelica]].

1. Install Articula from the Launcher, or run `paperboat app install articula`.
2. Make an empty folder for your models, for example `~/work`.
3. Open Articula from the Launcher.

> [!note] Screenshot placeholder: articula-getting-started-start-page
> **Shows:** the Articula window on its Start page, with no folder open.
> **State:** first start on a clean profile, with no recent folders or hubs.
> **Label:** 1 the actions to open a folder, open a file and make a new model; 2 the recent list.
> **Crop:** whole window 1440x900. Light and dark.

## The first model

1. Press {kbd}`Ctrl Shift O` and open your folder.
2. If Articula asks to install the Modelica Standard Library, choose **Install**. This model does not need it, but most models do.
3. Press {kbd}`Ctrl N`, keep the name `NewModel` and choose **Create**.
4. Open the **Text** view of the model.
5. Replace the text with:

```modelica
model NewModel
  "A first-order decay."
  parameter Real k = 1 "Rate";
  Real x(start = 1, fixed = true);
equation
  der(x) = -k * x;
end NewModel;
```

6. Press {kbd}`Ctrl S`.
7. Press {kbd}`Ctrl Shift C` to check the model.

The notch at the foot of the model shows that it is balanced: it has as many equations as unknowns.

> [!note] Screenshot placeholder: articula-getting-started-text
> **Shows:** the window with `NewModel` open in the Text view.
> **State:** the model above, saved and checked, no errors.
> **Label:** 1 Files with `NewModel.mo`; 2 the Text view; 3 the check mark in the notch; 4 Source and Simulate on the right.
> **Crop:** whole window 1440x900. Light and dark.

## Simulate

1. Press {kbd}`Ctrl R`.

The first run builds the model, which takes longer than the next ones. When it ends, a plot shows `x` falling from 1 towards 0. After one second it is about 0.37.

2. In the variables list, under **Parameters**, set `k` to `3`.
3. Choose **Re-simulate**.

The second run reuses the build. The plot shows the new curve, with the earlier run dashed.

> [!note] Screenshot placeholder: articula-getting-started-result
> **Shows:** Source and Simulate with the plot and the variables list.
> **State:** `NewModel` run once with `k = 1` and re-simulated with `k = 3`.
> **Label:** 1 the plot tabs; 2 the run chips; 3 the parameter `k`; 4 the **CSV** key.
> **Crop:** the Simulate panel. Light and dark.

## Keep the results

1. In the plot, choose **CSV**.

Articula downloads the series shown in the plot, as `NewModel-Plot 1.csv` or a name like it.

## Where to go next

- [[tutorials/rc-circuit|Build a circuit from library parts]].
- [[guides/write/draw-a-diagram|Draw a diagram]].
- [[guides/run/set-up-a-simulation|Set up a simulation]].

## All the documentation

```toctree
[[index]]
[[tutorials/index]]
[[guides/index]]
[[concepts/index]]
[[reference/index]]
[[with-other-apps]]
[[troubleshooting]]
[[release-notes]]
[[technical/index]]
```

## See also

- [[reference/interface|The window]]
- [[concepts/models-and-text|Models and text]]
