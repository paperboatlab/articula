# Commands

The commands of the app, then the `articula` command line.

```reference commands
```

## The command line

The command is the app's own `bin/articula`, in `~/.local/share/paperboat/apps/articula/` after an install. It is not put on your `PATH`.

| Command | Does |
| --- | --- |
| `articula [<folder>\|Model.mo] [--port N] [--app dir]` | Serves Articula. The port is 30472, else the first free one from 30500 to 30599 |
| `articula check <Model.mo> [--model Name]` | Checks a model |
| `articula generate <Model.mo> --model <Name> [--out dir] [--path auto\|ode]` | Writes a station folder, by default `<model>-cpp/` |
| `articula icon <Model.mo\|Name> [--class Name]` | Prints a class's icon as JSON |
| `articula export <Model.mo> --model <Name> --as <kind> […]` | Exports, see below |
| `articula export --from-pst <old.pst> [--out new.pst] [--replace]` | Exports an old station again from the Modelica inside it |
| `articula --help`, `articula --version` | Help and version |

### articula export

`--as` is `station`, `linear-station`, `linear`, `fmu`, `flat` or `equations`.

| Option | Values | Default | Meaning |
| --- | --- | --- | --- |
| `--out` | a file | the model's name in the current folder | Where to write |
| `--set` | `a=1,b=2` | none | Parameters of the operating point |
| `--at` | seconds | 0 | Time of the operating point |
| `--lang` | julia, python, matlab, modelica | julia | Language of a linear model |
| `--fmi` | 2.0, 3.0 | 2.0 | FMI version |
| `--type` | cs, me | cs | Co-simulation or model exchange |
| `--solver` | cvode, euler | cvode | Solver inside a co-simulation FMU |
| `--stage` | flat, optimiser, backEnd | backEnd | Stage of the equations |
| `--path` | auto, ode | auto | Station path; both are the equations path |
| `--replace` | flag | off | Write over a file that is there |

Example:

```sh
articula export Furuta.mo --model Furuta --as linear --set alpha0=0 --lang julia --out pendulum-lin.jl
```

## See also

- [[reference/export-station|Station export]]
- [Commands (Paperboat)](pb:paperboat/reference/commands)
