# Export equations

Keep the equations of a model in a file: as text to read and to print, or as XML for a program that works with equations.

Both start from the flat model, the one list of equations that OpenModelica makes from all parts of a model. [[guides/see-results/read-the-flat-model|Read the flat model]] shows what is in it. To look at it, you need no export.

## Export the flat model

1. Open the model and press {kbd}`Ctrl E`.
2. Choose **Flat model**.
3. Press **Export flat model**.

For the circuit in [[tutorials/rc-circuit|Build an RC circuit from parts]], the file `out/RC.flat.mo` has 23 equations. It is a text for people. The names in it contain dots, such as `C1.v`, so no program opens it as a model again.

## Export the equations as XML

**Equations** in the same dialog writes `out/RC.dae.xml`. The file has each variable with its unit, its start value and its role (state, parameter or computed), each equation, and the order in which OpenModelica solves them.

This Python script lists the equations:

```python
import xml.etree.ElementTree as ET

dae = ET.parse("RC.dae.xml").getroot()
for equation in dae.find("equations"):
    print(equation.text.strip())
```

```text
C1.i = R1.v / R1.R_actual
R1.LossPower = R1.v * C1.i
R1.v = V1.V - C1.v
der(C1.v) = C1.i / C1.C
```

Four are left of the 23. OpenModelica has removed every equation that only says that two things are equal, and what remains is close to what you would write by hand: the current through the resistor, its loss, its voltage, and how fast the capacitor charges.

The **Stage** decides how these equations are written. With **Back end**, where the dialog starts, each is solved for the variable it gives, as above. With **Flat** or **Optimised** they stand as in the model: `C1.i = C1.C * der(C1.v)`.

## See also

- **Topics:** [[guides/see-results/read-the-flat-model|Read the flat model]], [[guides/share/export-a-linear-model|Export a linear model]]
- **Reference:** [[reference/export-equations|Equation export]]
