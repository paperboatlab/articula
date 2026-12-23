# Modelica support

What of Modelica and the Modelica Standard Library Articula handles.

## Language

OpenModelica reads, checks, simulates and exports the models. Paperboat's `omc` runtime is OpenModelica 1.27.1; an `omc` of your own may differ. What the compiler accepts can be simulated. The station export accepts less: see [[reference/export-station#what-a-station-cannot-take|What a station cannot take]].

## In the editor

| Area | What Articula does |
| --- | --- |
| Classes | Makes models, blocks, connectors, records and functions. Opens any `.mo`, packages included |
| Diagram | Parts, connections, modifiers, array connectors, conditional parts, Diagram text, rectangles and lines. Protected parts are not drawn |
| Parameters | The class's `Dialog` annotations (tabs, groups, `enable`), start values, any modification as text |
| Icon | Line, rectangle, ellipse, polygon, arc, text and connector placement |
| Text | All of the language, with marks for parse errors |
| Simulation | `experiment` and `__OpenModelica_simulationFlags` annotations are read and written |

## Modelica Standard Library

The library is installed from Paperboat's index as `modelica-standard-library`, at the version the index pins. Other libraries come from the OpenModelica index ([[guides/organise/manage-libraries|Manage libraries]]).

- Diagrams colour the domains `Mechanics.MultiBody`, `Thermal`, `Fluid`, `Magnetic`, `StateGraph` and `Clocked`, among others.
- A `Mechanics.MultiBody` run has a 3D view.
- A station takes the tables `CombiTable1Ds`, `CombiTable1Dv`, `CombiTable2Ds` and `CombiTimeTable` when the data is in the model.

## Code that runs on your computer

A model with external functions or functions that write is checked and drawn without running them; see [[concepts/openmodelica|OpenModelica and Articula]].

## See also

- [[reference/export-station|Station export]]
