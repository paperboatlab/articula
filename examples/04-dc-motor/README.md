# 04 DC motor

Modelica Standard Library parts from two domains: an armature circuit (`Modelica.Electrical.Analog`) whose EMF turns a rotor, and an elastic shaft to the load (`Modelica.Mechanics.Rotational`), on a 10 V step. The DC drive of Articula's station export, standalone.

One of Articula's examples.

**Docs:** Articula's manual, <https://paperboatlab.org/apps/articula/>.

## Open

```sh
paperboat app open articula .
```

The folder is the workspace: open `DCMotor` from **Files** and press **Simulate** (`Ctrl R`). It uses the Modelica Standard Library 4.1.0: Articula asks before it installs it.

## Check

```sh
paperboat example check .   # needs omc on PATH: omc simulate.mos, then compare with golden.json
```

It checks the armature current and the load's speed at the experiment's output times (`example.toml`).
