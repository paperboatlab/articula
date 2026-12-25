# 01 First-order decay

The smallest model: one state and one equation, `der(x) = -x/tau`. Plain Modelica, no library.

One of Articula's examples.

**Docs:** Articula's manual, <https://paperboatlab.org/apps/articula/>.

## Open

```sh
paperboat app open articula .
```

The folder is the workspace: open `Decay` from **Files** and press **Simulate** (`Ctrl R`).

## Check

```sh
paperboat example check .   # needs omc on PATH: omc simulate.mos, then compare with golden.json
```

It checks `x` against `exp(-t/tau)`, to 1e-4 at the experiment's output times (`example.toml`).
