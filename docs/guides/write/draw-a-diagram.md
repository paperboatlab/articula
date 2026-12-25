# Draw a diagram

On a diagram you build a model from finished parts. You place the parts and join their connectors with wires; every part brings its own equations, and every wire adds the ones that join them. Articula writes all of it into the model's text.

> [!note] Picture: articula-draw-a-diagram-canvas
> **Shows:** a wire selected on a diagram, with its bends.
> **State:** the finished model `RC` of the tutorial *Build an RC circuit from parts* (`V1.V` 5, `R1.R` 1k, `C1.C` 1m), open in the **Diagram** view, fitted; the wire from `C1.n` to `V1.n` selected.
> **Labels:** 1 the views, 2 a part, 3 the selected wire, 4 text, rectangle and line, 5 the map of the diagram.
> **Crop:** the diagram.
> **Place:** Also in `reference/interface.md`, section *The model*, after its first paragraph.
> **Alt:** A diagram with one wire selected and small squares on it.
> **Caption:** Drag a square on the selected wire to move that stretch.

## Place a part

1. Choose **Diagram** at the top right of the model (1).
2. Press {kbd}`Ctrl B` and choose the **Library** tab.
3. Type a word in the search field, for example `resistor`, and drag the card onto the diagram.

A double click on the card, or **Add** on it, places the part for you, and the message that follows has **Remove**. Your own classes stand in the Library below **Modelica** once you have opened them: a package under its name, single classes under **Project**. Click the name to see their cards.

Without the mouse, press {kbd}`/` on the diagram, type a word and press {kbd}`Enter`. The box finds the parts of the Modelica Standard Library, and it knows other words for the common ones: `voltmeter` finds the `VoltageSensor`, `earth` the `Ground`. Search ({kbd}`Ctrl K`) finds them as well, beside the commands and your files.

A new part gets a letter and a number for a name: a resistor becomes `R1`, a capacitor `C1`, the next resistor `R2`. To give it a longer name, change it in the text, everywhere it is used. A part that others look for by its name, such as the `World` of a mechanism, gets that name, here `world`.

## Join two parts

Drag from a connector of one part to a connector of the other. The wire takes the colour of what runs through it: blue for electricity, grey for turning shafts, green for sliding parts, red for heat. In the text it is one line:

```modelica
connect(R1.n, C1.p);
```

You can run several wires to one connector. They meet in one point, as in a circuit.

Only connectors of the same kind fit together. When two don't, Articula draws no wire and says why, for example *an output joins only an input*. To read a voltage, a speed or a temperature as a signal, place a sensor between the part and the signal, such as `VoltageSensor` or `SpeedSensor`.

Click a wire to select it (3). It gets a small square on each of its stretches: drag one to move that stretch.

## Put a part into a wire

> [!note] Picture: articula-draw-a-diagram-quick-add
> **Shows:** the quick add box with a word typed.
> **State:** the finished model `RC` of the tutorial *Build an RC circuit from parts* (`V1.V` 5, `R1.R` 1k, `C1.C` 1m), open in the **Diagram** view, fitted; the wire from `R1.n` to `C1.p` selected; {kbd}`/` pressed and `inductor` typed.
> **Crop:** the box and the wire under it.
> **Alt:** A search box over a diagram with a list of parts.
> **Caption:** With a wire selected, the part goes into the wire.

Select a wire, press {kbd}`/` and type the name of the part. The line under the list says what is going to happen, here *Insert L1: R1.n -> p, n -> C1.p*. {kbd}`Enter` cuts the wire, places the part and joins both ends to it. When a part doesn't fit into the wire, the line says why.

## Arrange the diagram

Drag a part (2) to move it. To work on several parts at once, hold {kbd}`Shift` and drag a box around them, or hold {kbd}`Ctrl` and click one after the other. They then move together, and these keys work on all of them:

| Key | What it does |
| --- | --- |
| {kbd}`R`, {kbd}`Shift R` | Turns the part to the right, to the left |
| {kbd}`F`, {kbd}`Alt F` | Flips it left to right, top to bottom |
| {kbd}`Ctrl D` | Makes a copy with the same values |
| {kbd}`Delete` | Removes the part and its wires, the selected wire, or the selected drawing |
| {kbd}`Ctrl Z`, {kbd}`Ctrl Shift Z` | Takes back the last change, and makes it again |

The wheel zooms, and dragging the empty diagram moves it. The keys at the foot of the diagram zoom too, and fit the whole model into the view. The map at the right (5) shows the whole diagram; click in it to go to another place. {kbd}`?` lists what the mouse and the keys do on a diagram.

Every diagram has its own history. When you come back to a model, {kbd}`Ctrl Z` still takes back what you did there before.

## Add a note or a frame

The three tools at the foot (4) put a text, a rectangle or a line on the diagram. Choose one, then click the place. The new drawing is selected:

- Drag it to move it. You take a rectangle by its line, so the parts inside it stay free.
- Drag a square at a corner to change the size of a text or a rectangle. A line has a square at each end.
- Double-click a text to type other words. {kbd}`Enter` keeps them, {kbd}`Esc` goes back to the old ones.
- Press {kbd}`Delete` to remove it.

Select a frame together with the parts in it, and they move as one.

Colours, dashes and fills are written in the **Text** view, at the end of the model. This is a dashed frame with a title, around the resistor and the capacitor of a circuit:

```modelica
annotation(Diagram(graphics = {
  Rectangle(extent = {{120, -45}, {290, -205}}, pattern = LinePattern.Dash),
  Text(extent = {{120, -25}, {180, -40}}, textString = "Filter")}));
```

Each `extent` gives two opposite corners, x and y, in the same units as the places of the parts.

## Arrays and optional parts

Some parts stand for more than one, or are there only sometimes. The diagram shows both:

- An **array** of parts, such as three equal cells of a battery, is drawn as a stack with its size, `[3]`. When you drop a wire on a connector that is an array, such as the output of a table, a list asks for the element. Where the block can grow, the last choice adds a new element: a sum gets one more input with each wire you bring to it. Two arrays of the same size that have no wire yet are joined whole, by one wire.
- A **conditional** part has a dashed outline and its condition, such as `if useHeatPort`. When the condition is false, the part isn't in the model, and its label starts with *off*.
- A part in a `protected` section isn't drawn; the text shows it. A part that the class **inherits** from another one isn't drawn either; open the other class to see it. The menu **⋮** of the notch says how many there are.

A part that you declared as text, without a place, stands in a row with the others until you drag it where you want it.

## Troubleshooting

| Problem | Cause and fix |
| --- | --- |
| The Library has no parts | The Modelica Standard Library isn't installed: [[guides/organise/manage-libraries\|Install Modelica libraries]]. |
| Parts can't be moved | The model is an example, which is read-only. Copy it to a folder of your own: [[guides/organise/open-examples\|Open an example]]. |
| A part that the text declares isn't on the diagram | It stands in a `protected` section, or it comes from the class that this one extends. Both are in the model all the same: [[reference/modelica-support#the-diagram\|Modelica support]] lists what the diagram draws. |
| *Nothing changed: its text is an expression …* | The words, the place or the size of this drawing are written as a formula. Change them in the **Text** view. |

## See also

- **Topics:** [[guides/write/set-parameters|Set the parameters of a part]], [[tutorials/rc-circuit|Build an RC circuit from parts]]
- **Concepts:** [[concepts/models-and-text|Models and text]]
- **Reference:** [[reference/shortcuts|Keyboard shortcuts]]
