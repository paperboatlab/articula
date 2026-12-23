# File formats

The files Articula reads and writes.

| File | Read | Written | What it is |
| --- | --- | --- | --- |
| `.mo` | yes | yes | A Modelica class or package, the model itself. UTF-8 |
| `package.order` | yes | yes | The order of a package's classes |
| `.pst` | with `--from-pst` | yes | A station for Simplicial |
| `.fmu` | no | yes | An FMI unit |
| `.flat.mo` | no | yes | The flat model |
| `.dae.xml` | no | yes | OpenModelica's equations as XML |
| `.jl`, `.py`, `.m`, `.mo` | no | yes | A linear model |
| `.csv` | yes | yes | A data table to import; results and plot series |
| `.toml`, `.json` | yes | no | Parameters or a linear model to import |
| `.webp`, `.png`, `.scene.toml` | no | yes | Screenshots |
| `.pbpkg` | no | yes | A Paperboat package in one file |

A save keeps everything outside what you changed, including the file's line endings.

## Import files

- **Parameters** (`.toml` or `.json`): names with numeric values.
- **Data table** (`.csv`): a header line, time in the first column, a number in every cell, the same number of columns on each line.
- **Linear model** (`.toml`): a matrix `K`, or matrices `A`, `B`, `C` and `D`.

## Folders Articula writes

| Folder | What goes there |
| --- | --- |
| `stations/` | Station files |
| `<model folder>/out/` | Linear models, FMUs, flat models, equations |
| `runs/<date>_<model>/` | Results |
| `screenshots/` | Screenshots |
| `.articula/trash/` | A folder's trash |
| `.paperboat/trash/` | A hub's trash |

## See also

- [[guides/share/index|Share]]
