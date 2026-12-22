# 06 Speed control

A feedback loop from MSL blocks: a PI controller (`Modelica.Blocks.Continuous.LimPID`) drives a torque on a loaded shaft to hold a speed set point. Its torque saturates while the shaft spins up, and anti-windup keeps the overshoot small.

One of Articula's examples.

**Docs:** Articula's manual, <https://paperboatlab.org/apps/articula/>.

## Open

```sh
paperboat app open articula .
```

The folder is the workspace: open `SpeedControl` from **Files** and press **Simulate** (`Ctrl R`). It uses the Modelica Standard Library 4.1.0: Articula asks before it installs it.

## Check

```sh
paperboat example check .   # needs omc on PATH: omc simulate.mos, then compare with golden.json
```

It checks the shaft's speed and the controller's torque at the experiment's output times (`example.toml`).
