# Run simulations

Check a model, run it, and run it again with other values.

A simulation computes how the variables of a model change from a start time to a stop time. OpenModelica does it in two steps: it builds a program from the model, which takes a few seconds, and then runs that program, which is often much faster. That is why Articula has two keys. **Simulate** builds and runs. **Re-simulate** runs the program again with other parameter values and skips the build.

A model runs when it is **balanced**, which means that it has as many equations as unknowns. Check it first when you have changed its structure; the check is quick and names what is missing.

> [!note] Picture: articula-run-result
> **Shows:** the text of the mass on its spring, the figure of a run beside it with the two curves, and the card of the run.
> **State:** the example 02 Mass-spring-damper, the **Text** view, run once, the card open.
> **Crop:** the window below the top bar.
> **Place:** also in `tutorials/index.md`, table *Examples*, 02 Mass-spring-damper.
> **Alt:** The text of a model, a plot of a damped oscillation beside it and the card of the run.
> **Caption:** A mass on a spring, let go 10 cm from rest: the model, and what it does in ten seconds.

## Topics

### Prepare

```toctree hidden
[[guides/run/set-up-openmodelica]]
[[guides/run/check-a-model]]
```

- [[guides/run/set-up-openmodelica|Set up OpenModelica]]: see what your computer needs, and whether the solver is ready
- [[guides/run/check-a-model|Check a model]]: find wrong names and missing equations before a run

### Run

```toctree hidden
[[guides/run/simulate]]
[[guides/run/change-parameters]]
[[guides/run/drive-inputs]]
[[guides/run/set-up-a-simulation]]
```

- [[guides/run/simulate|Simulate a model]]: compute the curves from a start time to a stop time
- [[guides/run/change-parameters|Run again with other values]]: try another value in a moment, and see both runs in one figure
- [[guides/run/drive-inputs|Give an input a signal]]: drive a model that has inputs with a step, a ramp or a sine
- [[guides/run/set-up-a-simulation|Set up a simulation]]: choose the solver, how exact it is and how many points you get

### When a run fails

```toctree hidden
[[guides/run/fix-a-stopped-run]]
```

- [[guides/run/fix-a-stopped-run|Fix a stopped run]]: find out why a run ended early, and repair the model

## Examples

| Example | What it shows |
| --- | --- |
| [[getting-started\|Getting started with Articula]] | A first run, and a second one with another value |
| [[tutorials/bouncing-ball\|Write a bouncing ball]] | A run with events, and two runs in one figure |
| [[guides/run/fix-a-stopped-run\|Fix a stopped run]] | A model that stops early, and how to find the cause |

## Related information

- [[concepts/runs|Runs]]: what is built, what is kept, and what a new run needs
- [[concepts/openmodelica|OpenModelica and Articula]]: which program does what
- [[reference/simulation-settings|Simulation settings]]: every solver and option
- [[guides/see-results/index|See results]]: the next step
