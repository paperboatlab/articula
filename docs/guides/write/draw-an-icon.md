# Draw an icon

The icon is the picture of a class when it is a part of something else: on a diagram, and as a station in Simplicial. You draw it from a few shapes in the **Icon** view, and place the connectors at its edges.

> [!note] Picture: articula-draw-an-icon-view
> **Shows:** the icon of a tank in the Icon view, with its panel.
> **State:** `Tanks.Tank` of the tutorial *Make two tanks and a pipe* in the **Icon** view; the blue rectangle of the water selected.
> **Labels:** 1 the tools, 2 grid and snap, 3 the shape's properties, 4 the layers, 5 the connectors, 6 the icon on a light and on a dark background.
> **Crop:** the Icon view and the panel at its right.
> **Alt:** The icon of a tank, and beside it a panel with drawing tools and the properties of a shape.
> **Caption:** The icon of `Tank`. The selected shape is the water.

## Draw the shapes

1. Open the class and choose **Icon** at the top right.
2. Choose a tool in the panel at the right (1), for example the rectangle. Its name shows when you point at it.
3. Drag on the plate, the tile that stands for the part.
4. Press **Save**.

The tank in the picture has two rectangles: one for its wall, and one with a blue fill for the water. The name of the part isn't drawn; it stands under every icon by itself.

| Tool | How you use it |
| --- | --- |
| **line**, **rect**, **ellipse**, **arc** | Drag from one corner to the other |
| **polygon** | Drag. It starts as a triangle; change its points in the text |
| **text** | Click. A text appears in the middle of the plate: type its words in the panel, and drag it to its place |
| **pin** | Click an edge to put the selected connector there |

A text can show the value of a parameter: `A = {A}` reads *A = 2* on a tank whose parameter `A` is 2. On a diagram the words are drawn smaller than in the Icon view, so choose the size **30** for them.

## Change a shape

With **select**, click a shape. Drag it to move it, or a corner to resize it. Its line, weight, dash, fill, corners and position are in the panel (3), and the size and font of a text too. {kbd}`Ctrl` or {kbd}`Shift` and a click select several shapes; {kbd}`Ctrl D` copies them, {kbd}`Delete` removes them. {kbd}`Ctrl Z` takes back the last change of the icon, also after you have saved it.

Colours come from a small set that is easy to read on light and dark backgrounds. The foot of the panel shows the icon in both (6).

**Layers** (4) lists the shapes from front to back. Drag one in the list, or press {kbd}`Alt` with an arrow key, to move it in front of the others or behind them.

## Place the connectors

Each connector of the class is a small square on the edge of the plate. Drag it along the edge, or choose its side and position under **Connectors** (5). Put a pipe's openings left and right, the opening of a tank at the bottom: wires then run without crossing the parts. A connector that you drag to another side turns with it, so the arrow of an input still points into the part.

To add a connector, type its name and its class under the list, for example `b` and `Port`, and press **+**. The **pin** tool is then ready: click the edge where the connector belongs.

**Plate** makes the icon wider or taller, for a part with many connectors at one side.

## What it writes

The icon goes into the text as an `Icon` annotation, the way every Modelica program reads and writes it:

```modelica
annotation(Icon(graphics = {
  Rectangle(extent = {{-70, -90}, {70, 80}}, lineColor = {0, 0, 0}),
  Rectangle(extent = {{-70, -90}, {70, 0}}, lineColor = {0, 0, 0},
    fillColor = {2, 132, 199}, fillPattern = FillPattern.Solid)}));
```

This is the tank, without the entries that only repeat a default. The plate runs from -100 to 100 in both directions. A parameter that you typed as `{A}` stands in the file as `%A`. A save changes the shapes you worked on, and leaves the rest of the file as it was written.

## Troubleshooting

| Problem | Cause and fix |
| --- | --- |
| A diagram still shows the old icon, or misses a new connector | A window keeps the icon that it read first. Save, close the window, and open the folder again. |

## See also

- **Topics:** [[guides/write/choose-the-interface|Choose inputs and outputs]], [[guides/write/draw-a-diagram|Draw a diagram]]
- **Tutorials:** [[tutorials/two-tanks|Make two tanks and a pipe]]
