# Import parameters and data

Bring values from a file into the open model: parameters that you measured or identified, a signal that you recorded, or the gain of a controller.

The file has to be in your folder or hub. Every import shows what it changes before it does so, and {menu}`Edit > Undo` takes it back.

## Set parameters from a file

You measured the motor of the example *04 DC motor* and wrote the values into `measured.toml`:

```toml
R = 1.2
L = 0.04
k = 0.48
J_load = 0.06
```

1. Choose {menu}`Model > Import > Parameters…`.
2. Choose the file. **Into** is the model itself.
3. Compare the old values with the new ones, and press **Import parameters**.

> [!note] Picture: articula-import-data-parameters
> **Shows:** the import dialog with old and new values side by side.
> **State:** the example *04 DC motor* copied to a folder `motor`, `DCMotor` open; {menu}`Model > Import > Parameters…`; the file `measured.toml` of this page chosen.
> **Crop:** the dialog.
> **Alt:** The import dialog with a list of parameters, their old values and their new ones.
> **Caption:** Old and new values side by side, before anything changes.

Run the model again. The load now ends at 20.8 rad/s instead of 20, because the motor constant `k` is smaller.

Articula takes the numbers whose names it finds in the model and leaves the others out. Under **Into** you can also choose a part, to set the values of its dialog. A `.json` file works like a `.toml` file.

## Play back a measured signal

A pump filled a tank while somebody wrote down its flow in m³/s. This is the file `inflow.csv`:

```text
time,q_in
0,0.010
180,0.004
360,0.012
480,0.006
600,0.006
```

A model of the tank is fed with it like this:

1. Open the `Tank` of [[guides/write/choose-the-interface|Choose inputs and outputs]]. Then make a model `Filling` in the same folder, with this text:

   ```modelica
   model Filling "A tank fed with a measured flow"
     Tank tank;
   equation
   end Filling;
   ```

2. Choose {menu}`Model > Import > Data table…` and the file.
3. Leave the column `q_in` and **Hold** as they are. The pump keeps its flow until the next row.
4. Type `inflow` under **Name** and press **Import data table**.
5. In the **Text** view, connect the table to the tank, in the line after `equation`:

   ```modelica
     connect(inflow.y[1], tank.q_in);
   ```

The output `y` of the table has one element for each column that you chose, and `y[1]` is the first.

> [!note] Picture: articula-import-data-table
> **Shows:** the import dialog with the columns of a data file.
> **State:** the model `Filling` of this page with the part `tank`; {menu}`Model > Import > Data table…`; the file `inflow.csv` of this page chosen, **Hold**, name `inflow`.
> **Crop:** the dialog.
> **Alt:** The import dialog with the columns of a file and how to go between the rows.
> **Caption:** Choose the columns, and how the signal goes from one row to the next.

Run it for 600 seconds and plot `h` under **tank**. The level rises to 0.87 m in the first three minutes, falls while the pump is slow, and has its peak of 1.05 m after eight minutes:

![[data/filling.csv]]

The other choices for a signal between two rows are **Linear**, a straight line, and **Smooth**, a curve without corners. The numbers become part of the model, so it runs on a computer that doesn't have the file.

## Bring in a controller

A file with a gain matrix `K` becomes a block that computes the control signal, u = −K x. This is `gain.toml`, with the gain from [[guides/share/export-a-linear-model|Export a linear model]]:

```toml
K = [12.15, 1.7]
```

{menu}`Model > Import > Linear model…` adds the block with the name of the file. Its input takes the states, in the order of the gain. A file with the four matrices `A`, `B`, `C` and `D` becomes a block for a whole linear system, for example a controller with states of its own.

## Troubleshooting

| Problem | Cause and fix |
| --- | --- |
| *Nothing in the file matches its parameters* | The names in the file and in the model differ, or **Into** has the wrong part. Capital and small letters matter. |
| A line of the data file is refused | The message names the line. The first line needs the names of the columns, and every other line a number in each of them. |
| The file isn't in the list | It lies outside the folder or hub that is open. Copy it there. |
| A long recording is refused | The table becomes part of the model, and that takes at most 100,000 rows. Keep every tenth row, for example, or only the time that you need. |
| *Trying to override final element nout …* | A wire drawn on the diagram has written `nout = 1` or `nin = 1` into the imported block, which counts its connectors itself. Take that out in the text; the wire stays. |
| A second imported block isn't there | It lies on the first one. Drag it away. |
| **FMU** is grey | Articula can't read an FMU into a model. |

## See also

- **Topics:** [[guides/run/drive-inputs|Give an input a signal]], [[guides/share/export-a-linear-model|Export a linear model]], [[guides/share/export-results|Export results]]
- **Reference:** [[reference/formats|File formats]]
