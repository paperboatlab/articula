# 05 Double pendulum

`Modelica.Mechanics.MultiBody`: the World, two revolute joints and two box bodies, falling from horizontal with a damper on the upper joint. Articula draws the bodies in 3D. As MSL `MultiBody.Examples.Elementary.DoublePendulum`.

One of Articula's examples.

**Docs:** Articula's manual, <https://paperboatlab.org/apps/articula/>.

## Open

```sh
paperboat app open articula .
```

The folder is the workspace: open `DoublePendulum` from **Files** and press **Simulate** (`Ctrl R`). It uses the Modelica Standard Library 4.1.0: Articula asks before it installs it.

## Check

```sh
paperboat example check .   # needs omc on PATH: omc simulate.mos, then compare with golden.json
```

It checks both joint angles, to 1e-3 rad (the motion is chaotic, so the run is short) at the experiment's output times (`example.toml`).
