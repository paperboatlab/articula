# 02 Mass-spring-damper

A second-order system written as two first-order equations: a mass on a spring and a damper, released from rest, oscillates and decays. Plain Modelica, no library.

One of Articula's examples.

**Docs:** Articula's manual, <https://paperboatlab.org/apps/articula/>.

## Open

```sh
paperboat app open articula .
```

The folder is the workspace: open `MassSpringDamper` from **Files** and press **Simulate** (`Ctrl R`).

## Check

```sh
paperboat example check .   # needs omc on PATH: omc simulate.mos, then compare with golden.json
```

It checks the position `x` and velocity `v` at the experiment's output times (`example.toml`).
