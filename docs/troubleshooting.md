# Troubleshooting

What goes wrong most often in Articula, and what to do. When Articula shows a message, press **Learn more** on it, or look for its words in [[reference/messages|Messages]].

## OpenModelica

| Problem | Cause and fix |
| --- | --- |
| The first start takes minutes | OpenModelica is being downloaded, about 1.7 GB. It happens once. |
| *OpenModelica didn't start* | OpenModelica runs in Podman or Docker, and neither works on this computer. [[guides/run/set-up-openmodelica\|Set up OpenModelica]] shows what is needed. Put it right, and press **Retry**. |
| On a Mac, no model opens | Podman needs a virtual machine. Press **Make the machine** on the notification, or run `paperboat runtime machine init` in a terminal, once. |
| *OpenModelica stopped* | It crashed, or the computer ran out of memory. Check or run the model again: OpenModelica starts with the same files. What it said last is in the Console ({kbd}`` Ctrl ` ``), under **Log**. |
| *This folder has code that can run a program* | A class calls a function that could start a program or write a file. Press **Show code** to see it, and **Allow** if you trust it: [[concepts/openmodelica#code-inside-a-model\|Code inside a model]]. |

## Models

| Problem | Cause and fix |
| --- | --- |
| *under-determined by 1* | The model has one equation too few. [[guides/run/check-a-model#a-missing-equation\|Check a model]] shows how to find out which. |
| *R1.R needs a value* | The class of the part has no default for this parameter. Click the part and type the value. |
| *Tank.mo has a mistake on line 4: nothing can be drawn until it is corrected in Text.* | OpenModelica can't read the file. Choose **Text**, where the mistake is marked, and correct it. A check, a run and an export wait for it as well: [[guides/write/edit-as-text#open-a-file-with-a-mistake\|Open a file with a mistake]]. |
| *Class Tank not found in scope Filling.* | The name is misspelt, its library isn't installed, or the file with `Tank` is outside the [[concepts/workspaces#what-a-folder-means-for-a-model\|open folder]]. A mistake in the text of `Tank` gives the same message: open `Tank` to see it. |
| A part is an empty tile | Its class isn't found. A line above the model names a library that is missing. A class of your own has to lie in the open folder. |
| Two connectors can't be joined | They are of different kinds, and the message says which. A voltage or a speed becomes a signal through a sensor: [[guides/write/draw-a-diagram#join-two-parts\|Join two parts]]. |
| A part isn't on the diagram | It is `protected`, or it comes from the class that this one extends. It is in the model all the same: [[reference/modelica-support#the-diagram\|Modelica support]]. |
| A line above the model says that you don't have a library | The model uses that library. Press **Install**: [[guides/organise/manage-libraries\|Install Modelica libraries]]. |
| The Library has no parts | The Modelica Standard Library isn't installed. Get it with {menu}`Model > Libraries…`. |
| A model can't be changed | It is an example or belongs to a library, and both are read-only. Press **Copy to a folder…**, or [[guides/write/use-a-library-class\|start from the library class]]. |

## Files

| Problem | Cause and fix |
| --- | --- |
| *Tank.mo changed on disk* | Another program has written the file while you had changes in the text. **Load from disk** takes the file, and **Keep mine** your text. |
| *… isn't saved: the comment … would be lost* | A change on the diagram would drop a comment from the text. Make the change in the **Text** view. |
| *This file is no longer there*, *Moved to the trash* | Another window, person or program deleted, renamed or moved the file. Your changes are still in this window: [[guides/organise/open-and-save#when-the-file-goes-away\|bring the file back or save the model as another]]. |
| A new model isn't in your folder | No folder was open. The model is in `paperboat/articula` in your documents folder: [[concepts/workspaces\|Folders and hubs]]. |
| An example's export isn't in its folder | Nothing is written into an example. The file is in `paperboat/articula/exports` in your documents folder. |

## Runs

| Problem | Cause and fix |
| --- | --- |
| *Initialization failed* | OpenModelica found no state in which all equations hold at the start. Check the start values: [[guides/run/fix-a-stopped-run#a-start-that-doesn-t-fit\|A start that doesn't fit]]. |
| *Simulation stopped at t = 30.2 s* | A limit in the model was reached, or an equation has no solution any more. The card above the plot says which: [[guides/run/fix-a-stopped-run\|Fix a stopped run]]. |
| The curve has corners | The result has too few points. Raise the output intervals: [[guides/run/set-up-a-simulation\|Set up a simulation]]. |
| A changed value has no effect | The message *… ran without …* names it, with the reason. Press **Keep in model** and run again: [[guides/run/change-parameters\|Run again with other values]]. |
| **Re-simulate** builds the program again | Something else than the value of a parameter has changed, such as the text or the stop time. It takes longer, and the result is right. |
| The 3D view is empty | The model has no parts that move in space, or the run left out what the view needs: [[guides/see-results/view-in-3d\|Watch a model in 3D]]. |

## Exports

| Problem | Cause and fix |
| --- | --- |
| *… can't be a station yet* | The model uses something that has no place in a station: [[reference/export-station#what-a-station-cannot-take\|What a station cannot take]]. |
| *the station isn't packed* | The build failed, and the message says why. It needs Podman or Docker. |
| *Simplicial isn't installed* | Install it from the **Apps** page of the Launcher. |
| Another program refuses the FMU | The FMU holds a program for Linux, on every computer. [[guides/share/export-an-fmu\|Export an FMU]] says what helps. |

## If nothing helps

1. Close the window, and start Articula again from the Launcher. What you have saved stays as it is.
2. Look at what OpenModelica said, in the Console under **Log**. What Articula itself wrote is in a terminal: `paperboat session list` names the sessions, and `paperboat session logs articula-30472` shows the log of the one with that name, until you press {kbd}`Ctrl C`.
3. For a report, choose {menu}`Help > About Articula` and press **Copy version info**. The link **report an issue** in the same window leads to the place where we read it.

## See also

- **Topics:** [[guides/run/check-a-model|Check a model]], [[guides/run/fix-a-stopped-run|Fix a stopped run]]
- **Reference:** [[reference/messages|Messages]], [System requirements](pb:paperboat/reference/requirements), [Troubleshooting for all of Paperboat](pb:paperboat/troubleshooting)
