# Set up a simulation

Most models run well with the settings Articula starts with. Open **Simulation setup** when a curve looks coarse, a run is slow, or you want to know how far to trust the numbers.

> [!note] Picture: articula-set-up-a-simulation-dialog
> **Shows:** the Simulation setup dialog on its first tab.
> **State:** the example *02 Mass-spring-damper* copied to a folder `spring`, `MassSpringDamper` open; {menu}`Model > Simulation setup…`; tab **General**, with DASSL, 1e-6 and 500 output intervals; **Keep in the model** on.
> **Crop:** the dialog.
> **Place:** Also in `reference/interface.md`, section *Simulation setup*, after its first paragraph.
> **Alt:** The Simulation setup dialog with the solver, the tolerance, the number of output intervals and the start time.
> **Caption:** The first tab holds what matters for most runs.

{menu}`Model > Simulation setup…` opens the dialog, and so does the chip in the notch, which shows the solver and the tolerance, for example *DASSL · 1e-6*.

## Get a smooth curve

**Output intervals** says how many points the result has. With 20 intervals over ten seconds, there is one point every half second, and the curve of a swinging mass has corners. Take 500 and it is smooth.

More points don't make the result more exact. The solver chooses its own steps between them, as small as the tolerance demands.

## Choose the solver

A **solver** is the method that steps through time. **DASSL**, the default, changes its step as it goes: long where little happens, short where much does. It also copes with **stiff** models, which have very fast and very slow parts at once, such as an electric motor with its short electrical and long mechanical time constants. Stay with it unless you have a reason.

| You want | Choose |
| --- | --- |
| A result you can trust | **DASSL**, or **IDA** and **CVODE** as a second opinion |
| To see whether a surprise comes from the solver | Another solver. When two agree, it is the model |
| The same steps as a controller or a real-time simulator | A fixed-step solver, such as **Runge–Kutta 4** or **Euler** |

A fixed-step solver takes exactly one step for each output interval, and has no tolerance. Whether the steps are short enough is up to you. This is the mass on its spring, with 500 intervals over ten seconds:

![[data/solvers.csv]]

*The position of the mass. With Euler it seems to swing longer than it does.*

Euler takes the speed at the start of each step for the whole step, and the small error of every step adds up. After ten seconds it is at 0.0220 m, and DASSL at 0.0082 m. Runge–Kutta 4 also looks at the middle and the end of the step. Its curve lies on that of DASSL: the two are never more than about a hundredth of a millimetre apart.

## Set the tolerance

**Tolerance** is the error that DASSL, IDA, CVODE and GBODE may make in a step, relative to the value. The default 1e-6 is right for most models. To see how exact a result is, run once more with 1e-8 and compare: digits that stay the same can be trusted. The last position of the mass moves from 0.00822 m to 0.00823 m, so its first two digits were right.

## Catch a short pulse

A solver that chooses its steps can step over something short. Here a valve opens for half a second, in a run of 1000 seconds:

```modelica
model Pulse "Fills through a valve that opens for half a second"
  Real q = if time > 500 and time < 500.5 then 1 else 0 "Flow";
  Real h(start = 0, fixed = true) "Level";
equation
  der(h) = q;
end Pulse;
```

The level should rise to 0.5 and stays at 0. Nothing changes for 500 seconds, so DASSL takes long steps, and one of them passes the open valve.

Open the tab **Simulation flags** and type `-maxStepSize=0.1` under **More flags**. No step is longer than a tenth of a second now, and the level ends at 0.5. The sources in `Modelica.Blocks.Sources` don't need this: they tell the solver when they jump.

## Choose what the result holds

The **Output** tab matters for large models. **Variable filter** keeps only the variables whose names match a pattern, such as `load.*`, and **Protected variables** adds those that a class keeps to itself. The format **mat** stores the parameters too; **csv** can be read by any program.

## Ask OpenModelica for more

The **Simulation flags** tab is for the options of OpenModelica itself. Its **Log** choices make a run say more about its start, its steps or its equations, which helps to [[guides/run/fix-a-stopped-run|find out why it stopped]]. You find what they write in **Messages**.

## Keep the setup

With **Keep in the model** on, **Done** writes the setup into the model's text, and {kbd}`Ctrl S` saves it with the model. Every Modelica program reads it there, and everyone who opens the model runs it the same way:

```modelica
annotation(experiment(StartTime = 0, StopTime = 10, Tolerance = 1e-6, Interval = 0.02),
  __OpenModelica_simulationFlags(s = "dassl"));
```

With it off, the setup stays in your browser, where it goes before the one in the model, and the model isn't touched. That is also so for an example. It belongs to the file: rename or move the file in **Files**, and the setup goes along. **Defaults** goes back to the settings Articula starts with.

## See also

- **Concepts:** [[concepts/runs|Runs]]
- **Reference:** [[reference/simulation-settings|Simulation settings]], every solver, option and limit
