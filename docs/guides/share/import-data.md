# Import parameters, data and controllers

Do this to bring values from a file into the open model.

## Steps

1. Put the file in the folder or hub.
2. Choose {menu}`Model > Import` and the kind: **Parameters**, **Data table** or **Linear model**.
3. Choose the file.
4. Check the preview.
5. Import.

## What you see

The model changes and a notification says what was set or added. Nothing is saved until you save.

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
