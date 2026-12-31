# File formats

The files that Articula reads and writes: your models, what it makes of them, and what it takes from other programs.

## Models

| File | What it is |
| --- | --- |
| `Tank.mo` | A class of the same name, as text in the language Modelica |
| `Tanks/package.mo` | A package. It is a folder with this file for the package itself, and one file for each class in it |
| `Tanks/package.order` | The order in which a package shows its classes. Articula keeps it up to date |

The text is in UTF-8. An older file in Latin-1 is read too, and saved as UTF-8. A file may hold several classes, or a whole package.

When you change something on the diagram, Articula changes that piece of the text. Your comments, the order and the line endings of Windows stay as they are.

## What an export writes

The names are those of a model `TwoTanks` in a package `Tanks`:

| Kind | File at first | Who reads it |
| --- | --- | --- |
| **Station** | `stations/two-tanks.pst` | Simplicial and Julix. [[reference/export-station\|Station export]] |
| **Linear station** | `stations/two-tanks-linear.pst` | The same |
| **Linear model** | `out/TwoTanks-lin.jl` | Julia, or with another ending Python, MATLAB or Modelica. [[reference/export-linear-model\|Linear model export]] |
| **FMU** | `out/Tanks.TwoTanks.fmu` | Other simulation programs. [[reference/export-fmu\|FMU export]] |
| **Flat model** | `out/TwoTanks.flat.mo` | People. [[reference/export-equations\|Equation export]] |
| **Equations** | `out/TwoTanks.dae.xml` | A program of yours. [[reference/export-equations\|Equation export]] |
| **Results** | `runs/2026-03-14_two-tanks/run.csv` | Scripts and spreadsheets. [[reference/results#the-two-files\|Results]] |
| **CSV** of a plot | `Tanks.TwoTanks-run1.csv` | The same. It goes to the downloads of the browser |

`stations` and `runs` are in the open folder, `out` is beside the model. You can type another place before you export. What you export from an example goes to `Documents/paperboat/articula/exports`, because nothing is written into an example.

## What an import reads

[[guides/share/import-data|Import parameters and data]] shows each of these at work. The file has to lie in the open folder or hub, and it may have up to 16 MB.

### Parameters: .toml or .json

A name and a number on each line:

```toml
R = 1.2
J_load = 0.06
```

Articula takes the names that the model or the part has. Other names are left out, and so are texts, lists and names inside a `[table]`.

### Data table: .csv

```text
time,q_in
0,0.010
180,0.004
```

- The first line has the names of the columns, with commas between them. A name with a comma in it stands in quotation marks: `"x[1,2]"`.
- The first column is the time in seconds, and it goes up from row to row.
- Every other cell is a number with a decimal point, such as `0.01`, `-3` or `1e-3`.
- Every row has as many cells as the first line. Empty lines are skipped, and so are lines with nothing in any cell, such as the `,,` that a spreadsheet can leave under its table.
- The rows are written into the model, with every column of the file. It takes at most 100,000 rows and 500,000 numbers.
- The file `run.csv` of an export has this form too.

### Linear model: .toml

Either a gain `K` or the four matrices of a linear system, each row in brackets of its own:

```toml
A = [[0, 1], [-2, -3]]
B = [[0], [1]]
C = [[1, 0]]
D = [[0]]
```

| In the file | The part you get |
| --- | --- |
| `K` | A `MatrixGain` with −K, for the control signal u = −K x |
| `A`, `B`, `C`, `D` | A `StateSpace` |

## Pictures and packages

| File | What it is |
| --- | --- |
| `screenshots/<name>-light.webp` or `.png` | A [[guides/see-results/take-a-screenshot\|screenshot]] with what you drew on it, one for each theme you chose |
| `screenshots/<name>.scene.toml` | The marks on a screenshot, to change them later |
| `tanks-0.1.0.pbpkg` | A [[guides/organise/make-a-package\|package]] in one file |

## What Articula keeps for itself

| Folder | What is in it |
| --- | --- |
| `.articula/runs` in a folder, `.paperboat/articula/runs` in a hub | The [[guides/see-results/compare-runs#how-long-runs-are-kept\|pinned runs]], one folder for each model: a [results file](pb:paperboat/reference/formats) (`.pbr`) for each run |
| `.articula/boards` in a folder, `.paperboat/articula/boards` in a hub | The [[guides/see-results/build-a-board\|Boards]]: a `.toml` file for each, and a folder beside it with the curves of its cards |
| `.articula/trash` in a folder | What you deleted in **Files**, for 30 days |
| `.paperboat/trash` in a hub | The same, for as long as **Keep in Trash** in the hub's settings says. All apps share it |
| `Documents/paperboat/articula` | Models that you make while no folder is open, and the exports of examples |

## Files of other apps

**Files** also lists what other apps have put in the folder: flows, notes, scripts, results, pictures. A click shows such a file and offers the app it belongs to. Articula doesn't change it.

## See also

- **Topics:** [[guides/share/index|Export and share models]], [[guides/share/import-data|Import parameters and data]]
- **Concepts:** [[concepts/workspaces|Folders and hubs]]
- **Paperboat:** [File formats](pb:paperboat/reference/formats), such as `.pbr` and `hub.toml`
