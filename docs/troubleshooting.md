# Troubleshooting

Symptom, cause and fix. Every message has its own entry in [[reference/messages|Messages]].

## Start and engine

| Symptom | Cause | Fix |
| --- | --- | --- |
| Articula asks for OpenModelica, or nothing checks | No runtime yet | [[guides/run/set-up-openmodelica\|Set up OpenModelica]] |
| "OpenModelica stopped" | `omc` ended, for example when out of memory | Do the action again: a new session starts. Read the Console's Log |
| The page says Articula stopped | The server ended | Start Articula from the Launcher |
| On a Mac, nothing runs | No podman or `omc` | [[guides/run/set-up-openmodelica\|Set up OpenModelica]] |

## Models

| Symptom | Cause | Fix |
| --- | --- | --- |
| "under-determined" or "unbalanced" | Equations and unknowns differ | [[concepts/balance\|Balance]] |
| A part is missing on the diagram | It is protected, or not drawable | Edit it in the Text view |
| Articula did not run the folder's code | The code runs or writes something on this computer | If you trust the folder, **Simulate** runs it |
| A save is refused | It would lose a comment or part of the file, or the file changed on disk | Read the message; reload or edit in Text |

## Runs

| Symptom | Cause | Fix |
| --- | --- | --- |
| Initialization failed | No solution for the start values | Set `start` with `fixed = true`; read the Log |
| The run stops part way | An `assert` or the solver | [[guides/run/fix-a-stopped-run\|Find why a run stopped]] |
| The run is ended after five minutes | The limit on a call to `omc` | Shorten the run, or use fewer intervals |
| Re-simulate builds again | The text, times or output changed | None needed |
| No 3D | No multibody shapes, or a csv or filtered run | [[guides/see-results/view-in-3d\|Watch a model in 3D]] |

## Export and libraries

| Symptom | Cause | Fix |
| --- | --- | --- |
| A station export fails | A part a station cannot take, or no podman or docker | [[reference/export-station#what-a-station-cannot-take\|What a station cannot take]] |
| "a library you don't have" | The model uses a library not installed | [[guides/organise/get-a-missing-library\|Get a library a model needs]] |
| "the package index could not be read" | No network | Try again online |

## See also

- [[reference/messages|Messages]]
