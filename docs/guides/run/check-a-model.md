# Check a model

A check reads the whole model without running it. Does every name exist? Do the parts fit together? Are there as many equations as unknowns? It takes a second or two and finds most mistakes before a run does. Articula checks each time you save the text; press {kbd}`Ctrl Shift C` to check at any other time.

The tank on this page passes the check:

```modelica
model Tank "A tank with a hole in its floor"
  parameter Real A = 1 "Area of the base in m2";
  parameter Real k = 0.04 "Size of the hole";
  Real h(start = 1, fixed = true) "Level in m";
  Real q_in "Flow in, in m3/s";
  Real q_out "Flow out, in m3/s";
equation
  A * der(h) = q_in - q_out;
  q_in = 0.05;
  q_out = k * sqrt(h);
end Tank;
```

The notch says **balanced**: three equations for the three unknowns `h`, `q_in` and `q_out`. Parameters aren't unknowns, because they have their values already.

## A missing equation

> [!note] Picture: articula-check-a-model-notch
> **Shows:** the open notch of a model with one equation too few.
> **State:** the model `Tank` of this page without its last equation, saved and checked; the notch open.
> **Crop:** the notch and the lines of text above it.
> **Alt:** The notch says under-determined by 1.
> **Caption:** The notch counts: three unknowns, two equations.

Take the last equation away and save. Nothing is misspelt, but nothing says any longer how fast the water leaves. The notch says so: *under-determined by 1 · 2 / 3 (1 fewer equation than unknowns)*.

To find what is missing, go through the unknowns and ask of each which equation gives it a value. OpenModelica helps when you simulate the model all the same. The **Log** in the Console ({kbd}`` Ctrl ` ``) then says *Variable h does not have any remaining equation to be solved in*: the first equation has to give `q_out`, and nothing is left for `h`. So the variable that it names is not always the one you forgot, but it is close to it.

With one equation too many, the notch says *unbalanced · 4 / 3 (1 more equation than unknowns)*. There, two equations say something about the same unknown.

## A wrong name

> [!note] Picture: articula-check-a-model-messages
> **Shows:** an error in the Console, with its file and line.
> **State:** the model `Tank` of this page with the misspelt name, checked; the Console on **Messages**; the error selected.
> **Crop:** the Console.
> **Place:** Also in `reference/interface.md`, section *Console*, after its first paragraph.
> **Alt:** An error card in the Console with the name that was not found and a link to its line.
> **Caption:** A message says what is wrong and where. Its link opens the line.

Now write the last equation as `q_out = k * sqrt(H)`. Modelica tells capital letters from small ones, and the model has no `H`:

*Variable H not found in scope Tank.*

The notch counts the errors, and the **Messages** tab of the Console shows each one with its place, here `Tank.mo:10:3` for line 10, character 3. Click the place to go to the line.

## A connector with nothing on it

A pin or a shaft that is wired to nothing is allowed: no current flows through it, and no torque. Mostly it was forgotten. The notch counts such connectors. Click the number in the open notch, and it names each one, for example *C1.n unconnected*, and offers a part that closes it: **Fix: Ground** for an electrical pin, **Fix: Fixed** for a shaft.

A part whose class has no default for a parameter is named too, as in *R1.R needs a value*. Click the part and [[guides/write/set-parameters|type the value]]. Until then OpenModelica takes a value of its own. Point at the words in the notch to see it: *No value set: R1.R counts as 1*.

## Check a whole package

In Files, right-click a package and choose **Check all**. Every model, block and class in it is checked. The Console sums it up and lists the result of each class:

*Check all in Tanks: 3 of 3 pass · 2.1 s*

Files marks each class that was checked, too.

Partial classes are skipped. They leave something open on purpose, for the classes that extend them.

In a terminal, `articula check` checks one file, for example in a script that tests your models. It ends with the exit code 0 when the model is in order, and with 1 when it isn't: [[reference/commands#articula-check|Commands]] shows what it prints.

## Troubleshooting

| Problem | Cause and fix |
| --- | --- |
| *Class Tank not found in scope Filling.* | The name is misspelt, its library isn't installed, or the file with `Tank` is outside the [[concepts/workspaces#what-a-folder-means-for-a-model\|open folder]]. A mistake in the text of `Tank` gives the same message: open `Tank` to see it. |
| *not checked* | The open class is a connector, a record or a function: only what can be simulated is counted. Or the folder holds code that could run a program, and you haven't allowed it. The notice above the model then shows the code and has **Allow**: [[concepts/openmodelica\|OpenModelica and Articula]]. |
| The check passes, and the simulation doesn't start | A check counts equations; it doesn't solve them. A circuit without a ground passes, for example. See [[guides/run/fix-a-stopped-run\|Fix a stopped run]]. |

## See also

- **Concepts:** [[concepts/balance|Balanced models]] explains the count, with connectors too
- **Reference:** [[reference/messages|Messages]]
