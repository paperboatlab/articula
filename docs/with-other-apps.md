# Work with other apps

A model is a file in a folder, and the other Paperboat apps open the same folder. Simplicial puts a controller around the model, a script in Julix computes what the controller needs, and a note in Malachite keeps the model, its curves and your reasons together.

![[diagrams/with-other-apps-1.diagram.svg]]

*What Articula gives to the other apps.*

## Go to another app

{kbd}`Alt A` lists the other apps. The one you choose opens on the same folder or [hub](pb:paperboat/concepts/hubs), and {kbd}`Alt Left` takes you back. [Switch to another app](pb:paperboat/guides/organise/switch-app) has more on this.

**Files** lists the files of all apps. Click a flow or a note, and Articula shows it, with a key at the top that opens it in its own app. To go there at once, choose **Straight to the app** under **Other apps** in {menu}`Settings > General`.

## Put a controller around the model

Export the model as a [[concepts/stations|station]], and it becomes a block in Simplicial, with the inputs and outputs you gave it. Its parameters are properties that you can still change there. In [[tutorials/station-for-simplicial|Control a model in Simplicial]], such a station is a tank, and three blocks around it hold the level at one metre.

While you still work on the model, **Start in Simplicial** in the **⋮** menu of the notch does the same without a file.

## Compute a controller from the model

Julix runs scripts in the language Julia. It gets the model as the four matrices that [[guides/share/export-a-linear-model|Export a linear model]] writes. This script takes the arm of that page, which has to stand upright on a motor, and computes the feedback of its angle and its speed:

```julia
include("out/Pendulum-lin.jl")
A, B = linearized_model()[6:7]

ω, ζ = 10.0, 0.9   # how fast the arm comes back, in rad/s, and how well damped
K = [A[2, 1] + ω^2, A[2, 2] + 2ζ * ω] / B[2]
write("gain.toml", "K = $(round.(K; digits = 2))\n")
```

The file it writes has one line:

```toml
K = [9.96, 1.42]
```

{menu}`Model > Import > Linear model…` turns this file into a block for the diagram, as [[guides/share/import-data|Import parameters and data]] shows. With this gain, an arm that leans by 11° is upright again after half a second. [Design a controller in Julix](pb:paperboat/workflows/controller-in-julix) goes through a whole design with a motor.

Julix also runs a station, for example a hundred times with a hundred sizes of the drain: [Simulate a station](pb:julix/guides/run/simulate-a-station).

## Keep the model in a note

In a note in Malachite, the line `![[Tank.mo]]` shows the model as a card with its name, its description and the key **Open in Articula**. The key **Save the plotted curves (CSV)** at the head of a figure saves its curves, for example as `Tank-run1.csv`. Put that file into the folder, and `![[Tank-run1.csv]]` draws them in the note. A note shows each file as it is now, so it follows when you change the model or save new curves.

If the folder is a hub, Malachite also keeps its history: [go back to an earlier version](pb:paperboat/guides/hubs/history) of a model as you would with a note. A hub has one trash for all apps.

## Which file goes where

| File | Comes from | Goes to |
| --- | --- | --- |
| `Tank.mo` | Articula | A note in Malachite |
| `stations/tank.pst` | **Station** in the export | A flow in Simplicial, a script in Julix |
| `out/Pendulum-lin.jl` | **Linear model** in the export | A script in Julix |
| `Tank-run1.csv`, `run.csv` | **Save the plotted curves (CSV)** at a figure, **Results** in the export | A note in Malachite, a script in Julix |
| `.articula/runs/…/run-1-2026-03-14-101500.pbr` | A [[guides/see-results/compare-runs#how-long-runs-are-kept\|pinned run]] | Julix, Malachite and Simplicial, which open it as a results file |
| `gain.toml` | A script in Julix | {menu}`Model > Import > Linear model…` |
| `measured.toml` | A script, or typed by hand | {menu}`Model > Import > Parameters…` |
| `inflow.csv` | A measurement, or a script | {menu}`Model > Import > Data table…` |

For programs outside Paperboat there is the [[guides/share/export-an-fmu|FMU]].

## What Paperboat does for Articula

Paperboat installs Articula and keeps it up to date. It also runs OpenModelica and keeps the Modelica libraries, so a library that you install once is there in every folder. {menu}`Model > Manage runtimes…` opens the page of the Launcher that shows whether OpenModelica runs: [Manage runtimes](pb:paperboat/guides/launcher/runtimes).

## See also

- **Topics:** [[guides/share/index|Export and share models]], [Work across apps](pb:paperboat/workflows/index)
- **Concepts:** [[concepts/workspaces|Folders and hubs]], [[concepts/stations|Stations]]
- **Other guides:** [Simplicial](pb:simplicial/index), [Julix](pb:julix/index), [Malachite](pb:malachite/index)
