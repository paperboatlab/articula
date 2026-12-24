# Concepts

What the things in Articula are, and why they behave as they do.

A model is a text: variables, and the equations between them. It can use ready parts from a **library**. OpenModelica reads the text, checks that it is **balanced**, which means that it has as many equations as unknowns, and makes a program from it. Each time that program computes the curves, you have a **run**. Your models live in a **folder** or a **hub**. A model that Simplicial works with goes there as a **station**.

Each page has a small example. If you know the physics but not Modelica, start with [[concepts/models-and-text|Models and text]].

## Topics

### Models

```toctree hidden
[[concepts/models-and-text]]
[[concepts/balance]]
[[concepts/libraries]]
```

- [[concepts/models-and-text|Models and text]]: what a model, a connector and an equation are
- [[concepts/balance|Balanced models]]: how equations and unknowns are counted, and how to find the missing one
- [[concepts/libraries|Libraries]]: where ready parts come from, and how a model finds them

### Simulation

```toctree hidden
[[concepts/openmodelica]]
[[concepts/runs]]
```

- [[concepts/openmodelica|OpenModelica and Articula]]: which program does what, and why Articula sometimes asks first
- [[concepts/runs|Runs]]: what is built, what is kept, and which changes make a run start over

### Files and other apps

```toctree hidden
[[concepts/workspaces]]
[[concepts/stations]]
```

- [[concepts/workspaces|Folders and hubs]]: what the two are, and which one to use
- [[concepts/stations|Stations]]: what your model becomes in Simplicial, and what follows from it

## Related information

- [[tutorials/index|Tutorials and examples]]
- [Concepts of Paperboat](pb:paperboat/concepts/index)
