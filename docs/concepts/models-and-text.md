# Models and text

A model is a class in a `.mo` file. The diagram, the icon, the variables and the text are views of that one file.

## Why

The file stays plain Modelica. Other tools read it, and you can keep it under version control.

## In practice

- A change on the diagram is written into the text in place. Comments and layout you did not touch are kept.
- A change in the text shows on the diagram after you save it.
- A save is refused, not forced, when it would lose something or when Articula cannot tell which part of the file the model is.
- A turned or flipped part is stored in its `Placement` annotation. Reading a file never changes it.
- A diagram draws what it can. Protected parts are not drawn, and the notch says so.

## See also

- [[guides/write/edit-as-text|Write a model as text]]
- [[guides/write/draw-a-diagram|Draw a diagram]]
- [[reference/modelica-support|Modelica support]]
