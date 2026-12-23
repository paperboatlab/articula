# Libraries

A library is a Modelica package that models use. Libraries are installed once, for you, and every folder sees them.

## Why

A model names what it needs in its `uses` annotation, so Articula can say what is missing on another computer.

## In practice

- The Modelica Standard Library is one of your libraries. Nothing installs it without your yes.
- Versions are read as three numbers: `3.2` means `3.2.0`. A version that is not numbers accepts any.
- A library that came with a Paperboat package changes only with that package.
- A library installed by another app shows at once.

## See also

- [[guides/organise/manage-libraries|Manage libraries]]
- [[guides/organise/get-a-missing-library|Get a library a model needs]]
