# Write models

Draw a model from parts, or write it as Modelica text.

A model is one class in a `.mo` file. You can look at it in several ways, and they all change the same file: the **Diagram** shows its parts and the wires between them, the **Text** shows its Modelica source, and the **Icon** shows how it looks as a part of another model. Draw when the system is built from known components, such as resistors, springs or controllers. Write text when you have the equations. Most models are a mix: small parts written as text, put together in a diagram.

Everything you write in Modelica is a class. A **model** or **block** holds equations and parts, a **connector** says how parts join, a **record** groups values, a **function** computes, and a **package** keeps classes together.

> [!note] Picture: articula-write-diagram
> **Shows:** a diagram with the parts of the library beside it.
> **State:** the finished model `RC` of the tutorial *Build an RC circuit from parts* (`V1.V` 5, `R1.R` 1k, `C1.C` 1m), open in the **Diagram** view, fitted; **Library** at the left on `Modelica.Electrical.Analog.Basic`.
> **Crop:** the Library and the diagram.
> **Alt:** Library parts as cards, and the diagram of an electric circuit.
> **Caption:** Parts come from the Library at the left and are wired on the diagram.

## Topics

### Models and other classes

```toctree hidden
[[guides/write/make-a-class]]
[[guides/write/edit-as-text]]
[[guides/write/use-a-library-class]]
```

- [[guides/write/make-a-class|Make a model or another class]]: start a new file, or add a class to a package
- [[guides/write/edit-as-text|Write a model as text]]: type equations, with help for the names, and see a mistake at its line
- [[guides/write/use-a-library-class|Start from a library class]]: read how a library part is made, then extend it or copy it

### Diagrams

```toctree hidden
[[guides/write/draw-a-diagram]]
[[guides/write/set-parameters]]
```

- [[guides/write/draw-a-diagram|Draw a diagram]]: place parts, join them with wires and arrange them
- [[guides/write/set-parameters|Set the parameters of a part]]: type a value beside the part, or join it to a parameter of the model

### What others see of a model

```toctree hidden
[[guides/write/choose-the-interface]]
[[guides/write/draw-an-icon]]
```

- [[guides/write/choose-the-interface|Choose inputs and outputs]]: decide which signals and values another program can reach
- [[guides/write/draw-an-icon|Draw an icon]]: give the model the picture that it has on other diagrams and in Simplicial

## Examples

| Example | What it shows |
| --- | --- |
| [[tutorials/rc-circuit\|Build an RC circuit from parts]] | A diagram from the first part to the plot |
| [[tutorials/bouncing-ball\|Write a bouncing ball]] | A model written as text, with an event |
| [[tutorials/two-tanks\|Make two tanks and a pipe]] | A connector, two parts and their icons in a package of your own |

## Related information

- [[concepts/models-and-text|Models and text]]: what a model, a connector and an equation are
- [[concepts/balance|Balanced models]]: why a model needs as many equations as unknowns
- [[reference/modelica-support|Modelica support]]: which parts of the language each view shows and changes
- [[reference/shortcuts|Keyboard shortcuts]]
