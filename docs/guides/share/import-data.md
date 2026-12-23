# Import parameters and data

Do this to bring values from a file into the open model.

> [!note] Picture: articula-import-data-parameters
> **Shows:** the import dialog with old and new values side by side.
> **State:** the example *04 DC motor* copied to a folder `motor`, `DCMotor` open; {menu}`Model > Import > Parameters`; the file `measured.toml` of this page chosen.
> **Crop:** the dialog.
> **Alt:** The import dialog with a list of parameters, their old values and their new ones.
> **Caption:** Old and new values side by side, before anything changes.

## Steps

1. Put the file in the folder or hub.
2. Choose {menu}`Model > Import` and the kind: **Parameters**, **Data table** or **Linear model**.
3. Choose the file.
4. Check the preview.
5. Import.

## What you see

The model changes and a notification says what was set or added. Nothing is saved until you save.

> [!note] Picture: articula-import-data-table
> **Shows:** the import dialog with the columns of a data file.
> **State:** the model of this page; {menu}`Model > Import > Data table`; the file `inflow.csv` of this page chosen.
> **Crop:** the dialog.
> **Alt:** The import dialog with the columns of a file and how to go between the rows.
> **Caption:** Choose the columns, and how the signal goes from one row to the next.

## Variations

- **Parameters** (`.toml`, `.json`): sets a part's modifiers or the model's own parameters where the names match and the values are numbers.
- **Data table** (`.csv`): adds a `CombiTimeTable` with the data written into the model. The first column is time. Choose the columns and how to go between rows: **Hold**, **Linear** or **Smooth**.
- **Linear model** (`.toml`): a gain matrix `K` alone adds a `MatrixGain` with u = −K x; `A`, `B`, `C` and `D` add a `StateSpace` block.
- **Undo:** {menu}`Edit > Undo`.

## If it doesn't work

- A CSV needs a header line, time first, numbers in every cell and the same count of columns on every line.
- The **FMU** import is not available.

## See also

- [[reference/formats|File formats]]
- [Julix's guide](pb:julix)
