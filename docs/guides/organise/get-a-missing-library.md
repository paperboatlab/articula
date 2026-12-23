# Get a library a model needs

Do this when a model opens with a line saying it uses a library you don't have.

## Steps

1. Read the line at the top of the model. There is one row for each library.
2. Choose **Install** or **Update** on a row, or **Install all**.

> [!note] Screenshot placeholder: articula-get-a-missing-library-notice
> **Shows:** the notice above a model.
> **State:** a model whose `uses` annotation names two libraries that are not installed.
> **Label:** 1 the line; 2 a library's row and version; 3 Install; 4 Install all; 5 the close key.
> **Crop:** the top of the model area. Light and dark.

## What you see

The row ticks, the library is loaded, and the line goes when every need is met.

## Variations

- A library no index has offers **Find in Packages…**.
- Close the line to hide it until the file opens again.
- The first time, with no Modelica Standard Library, Articula asks **Install the Modelica Standard Library?**. With your own copy in the way, it asks **Use the index's Modelica Standard Library?**: **Replace** or **Keep mine**.

## If it doesn't work

- The row says why it cannot be installed. **Details** shows it in the Console.

## See also

- [[concepts/libraries|Libraries]]
