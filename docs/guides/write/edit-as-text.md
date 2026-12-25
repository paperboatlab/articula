# Write a model as text

The **Text** view shows the Modelica source of the open class. Use it to write equations, algorithms and functions, or to paste a model from somewhere else. It is the same file that the other views show: a part you place on the diagram appears in the text at once, and a part you write as text appears on the diagram when you save.

## Write and save

1. Choose **Text** at the top right of the model.
2. Type or paste your text. The head of the view says *unsaved* until you save it.
3. Press {kbd}`Ctrl S`.

A save writes the file, brings the diagram and the list of variables up to date, and checks the model. The notch at the foot shows the result, for example **balanced**.

Give a parameter its unit and a few words when you declare it, as `tau` has here:

```modelica
model Coffee "A cup of coffee cools down to the temperature of the room"
  parameter Real T_room(unit = "degC") = 20 "Temperature of the room";
  parameter Real tau(unit = "s") = 600 "Time constant of the cup";
  Real T(unit = "degC", start = 90, fixed = true) "Temperature of the coffee";
equation
  der(T) = (T_room - T) / tau;
end Coffee;
```

The unit then stands beside the value wherever Articula asks for it, and an exported station shows the words to the person who uses it.

## Find and repair a mistake

> [!note] Picture: articula-edit-as-text-error
> **Shows:** a missing semicolon marked in the text.
> **State:** the model `Coffee` of *Getting started with Articula* in the **Text** view, with the semicolon after its equation deleted; the pointer on the marked place, so that its message shows.
> **Crop:** the text and the message.
> **Alt:** A line of a model underlined, with a message and a key that adds the semicolon.
> **Caption:** The line with the mistake is marked. **Add ;** repairs it.

When you stop typing for a moment, OpenModelica reads the text. A mistake gets a dot at the left of its line, and the place is underlined. Point at it to read what is wrong.

In the picture, the semicolon after the equation is missing. OpenModelica stumbles over it only at the next word, `end Coffee` on the line below. Articula marks the place where the semicolon belongs, and **Add ;** in the message puts it there.

This first look finds mistakes in the writing, such as a missing semicolon or `end`. Whether every name exists and the equations fit together is checked when you save. [[guides/run/check-a-model|Check a model]] shows such errors and how to repair them.

## Save unfinished work

You can save at any time, also in the middle of a sentence. When OpenModelica can't read the text, the file is still written as you typed it, and a line under the text says *Saved, but omc can't read it*, where omc is OpenModelica's compiler. The diagram keeps showing the last version that could be read, and follows again after the next save without a mistake.

## When the file changes outside Articula

Git, a script or another editor may change the file while it is open. If you have typed nothing, the view shows the new text by itself. If you have, Articula asks which version stays:

| Key | What happens |
| --- | --- |
| **Load from disk** | The view shows the file as it is now. What you typed is gone. |
| **Keep mine** | Your text is saved over the file. |
| **Not now** | Neither is saved. Articula asks again when you save. |

## Choose the keys and the look

Under {menu}`Edit`, **Editor keys: Standard**, **Vim** and **Helix** choose the keys of the text editor. In the last two, `:w` saves. Font, size, tab width, line wrapping and completion are on the **Editor** page of Settings, which [all Paperboat apps share](pb:paperboat/reference/settings).

## Tips

- {kbd}`Ctrl Z` in the text takes back what you typed; on the diagram and on the icon it takes back what you drew there. Each has its own history.
- **Copy** at the head of the view copies the whole text.
- In a hub that you share, several people type in the same text at once: [[guides/share/work-in-a-shared-hub|Work in a shared hub]].

## See also

- **Topics:** [[guides/run/check-a-model|Check a model]], [[guides/see-results/read-the-flat-model|Read the flat model]]
- **Concepts:** [[concepts/models-and-text|Models and text]]
- **Reference:** [[reference/modelica-support|Modelica support]], [[reference/messages|Messages]]
