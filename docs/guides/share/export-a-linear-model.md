# Export a linear model

Most methods to design a controller want a linear model: the four matrices A, B, C and D that describe how a system behaves close to one point. Articula computes them from your model and writes them as code for Julia, Python, MATLAB or Modelica.

The example is an arm on the shaft of a motor that should stand upright:

```modelica
model Pendulum "An arm on the shaft of a motor, standing up"
  parameter Real m = 0.5 "Mass in kg";
  parameter Real l = 0.4 "Length in m";
  parameter Real d = 0.02 "Friction in N.m.s";
  Modelica.Blocks.Interfaces.RealInput tau "Torque of the motor in N.m";
  Modelica.Blocks.Interfaces.RealOutput phi(start = 0, fixed = true)
    "Angle from upright in rad";
  Real w(start = 0, fixed = true) "Speed in rad/s";
equation
  der(phi) = w;
  m * l^2 * der(w) = m * 9.81 * l * sin(phi) - d * w + tau;
end Pendulum;
```

The input is `tau`, the output `phi`. Without a controller, the arm falls at the slightest push.

## Export the matrices

> [!note] Picture: articula-export-a-linear-model-dialog
> **Shows:** the export dialog on Linear model, with an operating point.
> **State:** the model `Pendulum` of this page in a folder `pendulum`; {kbd}`Ctrl E`; **Linear model**, language **Python**, the operating point as it is.
> **Crop:** the dialog.
> **Alt:** The export dialog with a language, an operating point and a time.
> **Caption:** Choose the language and the point around which the model is made linear.

1. Press {kbd}`Ctrl E` and choose **Linear model**.
2. Choose the language, here **Python**.
3. Leave the operating point as it is.
4. Press **Export linear model**.

The operating point is the state around which the model is made linear. It is the start of the simulation, with every input at its start value: here the arm stands upright and at rest, and the motor gives no torque. For another point, type other values of states and parameters under **Parameters**, for example `phi = 0.1`, or give a time in **At** to run the model that far first.

The file `out/Pendulum-lin.py` has a function that returns the matrices, and the names of the states, the inputs and the outputs in their order:

```python
    A = [[0, 1],
	[24.52499999999998, -0.2499999999999999]]

    B = [[0],
	[12.5]]

    stateVars  = ['phi','w']
    inputVars  = ['tau']
    outputVars = ['phi']
```

The 24.5 in A is what makes the arm fall: the further it leans, the faster it goes.

## Design a controller with them

This script computes a feedback of the angle and the speed with SciPy. Python can't import a file with a dash in its name, so export to `pendulum_lin.py`, beside the script.

```python
import numpy as np
from scipy.linalg import solve_continuous_are
from pendulum_lin import linearized_model

A, B = [np.array(M) for M in linearized_model()[5:7]]
Q = np.diag([100, 1])        # how much the angle and the speed matter
R = np.array([[1]])          # how much the torque costs
P = solve_continuous_are(A, B, Q, R)
print(np.linalg.solve(R, B.T @ P))
```

```text
[[12.15265474  1.69604917]]
```

So the torque is −12.15 times the angle minus 1.7 times the speed.

## Try it on the real model

A controller from a linear model has to prove itself on the nonlinear one. Make a second model with the arm, leaning by 0.2 rad (11°), and the gain:

```modelica
model Upright "The arm held upright by a controller"
  Pendulum arm(phi(start = 0.2));
  Modelica.Blocks.Math.MatrixGain gain(K = [-12.15, -1.7]);
equation
  gain.u = {arm.phi, arm.w};
  arm.tau = gain.y[1];
end Upright;
```

Run it for 2 seconds and plot `phi` under **arm**. After half a second the arm is upright:

![[data/upright.csv]]

[[guides/share/import-data|Import parameters and data]] shows how to read such a gain from a file.

## Troubleshooting

| Problem | Cause and fix |
| --- | --- |
| *linearize wrote nothing: …* | OpenModelica couldn't get the model to the operating point, and the message has its reason. Check the model, then run it to the time you gave in **At**. |
| The matrices B or C are empty | The model has no `RealInput` or no `RealOutput`. [[guides/write/choose-the-interface\|Choose inputs and outputs]] shows how to add them. |

## See also

- **Topics:** [[guides/share/import-data|Import parameters and data]], [[guides/share/export-a-station|Export a station]]
- **Reference:** [[reference/export-linear-model|Linear model export]]
- **Other guides:** [Julix](pb:julix/index) designs controllers in Julia, [Simplicial](pb:simplicial/index) runs them
