# Draw a diagram

On a diagram you build a model from finished parts. You place the parts and join their connectors with wires; every part brings its own equations, and every wire adds the ones that join them. Articula writes all of it into the model's text.

![A diagram with one wire selected and small squares on it.](../../shots/articula-draw-a-diagram-canvas-light.webp)

*Drag a square on the selected wire to move that stretch.*

## Place a part

1. Choose **Diagram** at the top right of the model (1).
2. Press {kbd}`Ctrl B` and choose the **Library** tab.
3. Type a word in the search field, for example `resistor`, and drag the card onto the diagram.

A double click on the card, or **Add** on it, places the part for you, and the message that follows has **Remove**. Your own classes stand in the Library below **Modelica** once you have opened them: a package under its name, single classes under **Project**. Click the name to see their cards.

Without the mouse, press {kbd}`/` on the diagram, type a word and press {kbd}`Enter`. The box finds your own models and the parts of the installed libraries, each with its icon. Among equal matches, your own come first, then those of other libraries, then those of the standard library. It knows other words for common parts: `voltmeter` finds the `VoltageSensor`, `earth` the `Ground`. The open model, and a model that holds it, aren't listed. Search ({kbd}`Ctrl K`) finds the parts as well, beside the commands and your files.

A new part gets a letter and a number for a name: a resistor becomes `R1`, a capacitor `C1`, the next resistor `R2`. To give it a longer name, change it in the text, everywhere it is used. A part that others look for by its name, such as the `World` of a mechanism, gets that name, here `world`.

## Join two parts

![A circuit diagram with a dashed line pulled out of a wire towards the port of a voltage sensor, and a dot where two wires part.](../../shots/articula-draw-a-diagram-branch-light.webp)

*A branch on its way to the sensor. The dot marks where the first branch leaves its wire.*

Drag from a connector of one part to a connector of the other. The wire takes the colour of what runs through it: blue for electricity, grey for turning shafts, green for sliding parts, red for heat. In the text it is one line:

```modelica
connect(R1.n, C1.p);
```

You can run several wires to one connector. They meet in one point, as in a circuit.

Only connectors of the same kind fit together. When two don't, Articula draws no wire and says why, for example *an output joins only an input*. To read a voltage, a speed or a temperature as a signal, place a sensor between the part and the signal, such as `VoltageSensor` or `SpeedSensor`.

Click a wire to select it (3). It gets a small square on each of its stretches: drag one to move that stretch.

## Pull a branch or move an end

A wire can also start on another wire. Hold {kbd}`Ctrl` and drag from the wire to a connector, or drag from it with the right button. A dot marks where the two part. In the circuit of the picture above, `C1.p` already has a wire to the resistor. To measure the voltage of the capacitor, place a `VoltageSensor` beside it, pull a branch from that wire to the upper pin `p` of the sensor, and one from the lower wire to its pin `n`. Each branch is a line like any other:

```modelica
connect(C1.p, v.p);
```

To move an end of a wire, drag the wire just beside the connector where it ends, and let go on another connector. Say the branch should measure the voltage of the resistor: drag the end at `n` of the sensor onto the left pin of `R1`. Let go on the empty diagram instead, and the wire is removed. {kbd}`Esc` before you let go leaves the wire as it was, and {kbd}`Ctrl Z` takes a move back. A wire that you have moved takes a new way, without the bends you had given it.

## Put a part into a wire

![A search box under a wire of a diagram, with a list of parts.](../../shots/articula-draw-a-diagram-quick-add-light.webp)

*With a wire selected, the part goes into the wire.*

Select a wire, press {kbd}`/` and type the name of the part. The box opens under the wire or over it, and beside a wire that is tall, so that you see both parts while you type. A line in the box says what is going to happen, here *Insert L1: R1.n -> p, n -> C1.p*. {kbd}`Enter` cuts the wire, places the part and joins both ends to it. When a part doesn't fit into the wire, the line says why.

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

A diagram whose parts lie on one another, such as one written as text, is quickly pulled apart. Press **Arrange** over the diagram, or choose {menu}`Edit > Arrange parts`. Parts that lie on each other, or on each other's names, move apart, and their wires go along.

> [!note] Picture: articula-draw-a-diagram-arrange-before
> **Shows:** a circuit whose four parts lie on one another.
> **State:** a folder with the model `RC`, whose parts are placed a few units apart; **Diagram**. Nothing pressed.
> **Crop:** the parts, with a margin.
> **Alt:** Four parts of a circuit piled on one another, their names and wires across each other.
> **Caption:** Before: the places in the text are too close.

> [!note] Picture: articula-draw-a-diagram-arrange-after
> **Shows:** the same circuit after **Arrange**.
> **State:** as the one before, then **Arrange** over the diagram, once.
> **Crop:** the same size as the one before, around the parts, without **Arrange**.
> **Alt:** The same circuit with its parts apart: a source, a resistor, a capacitor and a ground, joined by wires.
> **Caption:** After one press of **Arrange**.

**Arrange** turns and flips nothing, and leaves a drawing that has room as it is. It changes only the drawing, so the model computes what it did before. A crowded diagram may come out about twice as wide. The whole press is one change: {kbd}`Ctrl Z` takes it back, and {kbd}`Ctrl S` saves it.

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

## Bring signals together in a bus

A *bus* is a connector that carries many signals, each under a name of its own, so that one wire between a machine and its controller is enough. In Modelica it is an `expandable connector`. You don't list the signals in it, because each wire adds its own. Make one as a [[guides/write/make-a-class|class]] in your folder:

```modelica
expandable connector DriveBus "The signals of a drive"
  extends Modelica.Icons.SignalBus;
end DriveBus;
```

Once you have opened it, it stands in the Library under **Project**. Drag it onto the diagram like any other part. In this example it is called `bus`, and beside it is a speed sensor called `sensor`.

Drag a wire from the port `w` of the sensor to the bus and let go. A card asks for the **Name in the bus** and proposes that of the port. Type a better one, such as `speed`, and press {kbd}`Enter`.

To use the signal, drag a wire between the bus and an input. The card lists what the bus carries: press `speed` under **In it already**, then **Connect**. In the text these are two plain lines:

```modelica
connect(sensor.w, bus.speed);
connect(bus.speed, error.u2);
```

![A card on a diagram that asks for the name of a signal in a bus.](../../shots/articula-draw-a-diagram-bus-light.webp)

*The card lists what the bus carries.*

{kbd}`Esc`, or a click beside the card, takes the wire back. Later, one {kbd}`Ctrl Z` takes the wire and the name together.

Under the field, the card says what becomes of the name:

| The card says | What it means |
| --- | --- |
| *joins speed, which sensor.w is wired to* | The bus has this signal, and the wire uses it |
| *speed comes from sensor.w already* | Two outputs can't give the same signal. Choose another name |
| *end is a word of Modelica's own* | Modelica uses the word itself. Choose another name |
| *a signal name starts with a letter or _ and holds letters, digits and _* | The name has a space, a dash or another character that Modelica doesn't take |

A wire from one bus to another joins them whole, with all their signals, and asks for no name.

## Troubleshooting

| Problem | Cause and fix |
| --- | --- |
| The Library has no parts | The Modelica Standard Library isn't installed: [[guides/organise/manage-libraries\|Install Modelica libraries]]. |
| Parts can't be moved | The model is an example, which is read-only. Copy it to a folder of your own: [[guides/organise/open-examples\|Open an example]]. |
| Dragging moves the end of a wire where you wanted a branch | You started close to a connector. Start the branch further along the wire. |
| A part that the text declares isn't on the diagram | It stands in a `protected` section, or it comes from the class that this one extends. Both are in the model all the same: [[reference/modelica-support#the-diagram\|Modelica support]] lists what the diagram draws. |
| *Nothing changed: its text is an expression …* | The words, the place or the size of this drawing are written as a formula. Change them in the **Text** view. |

## See also

- **Topics:** [[guides/write/set-parameters|Set the parameters of a part]], [[tutorials/rc-circuit|Build an RC circuit from parts]]
- **Concepts:** [[concepts/models-and-text|Models and text]]
- **Reference:** [[reference/shortcuts|Keyboard shortcuts]]
