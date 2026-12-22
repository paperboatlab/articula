# 03 Tank loop

A package of your own, `Basics`: a connector, a record, a function, a block and the models built from them. In `Loop` a pump fills a tank until the tank's head stalls it; `Control` uses the block and the function. No library.

One of Articula's examples.

**Docs:** Articula's manual, <https://paperboatlab.org/apps/articula/>.

## Open

```sh
paperboat app open articula .
```

The folder is the workspace: open `Basics` › `Loop` from **Files** and press **Simulate** (`Ctrl R`).

## Check

```sh
paperboat example check .   # needs omc on PATH: omc simulate.mos, then compare with golden.json
```

It checks the tank's level and inflow at the experiment's output times (`example.toml`).
