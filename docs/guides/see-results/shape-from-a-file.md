# Give a part a shape from a file

A body of a mechanism can look like the real thing. Give a **MultiBody** shape a 3D file, such as one from a CAD program, and the **3D** view draws it and moves it with the part. This page makes a swinging arm from a file that is small enough to type.

> [!note] Picture: articula-shape-from-a-file-arm
> **Shows:** the 3D view of the arm with its paddle, on its joint, partway through a swing.
> **State:** a folder with the package `Lab` of this page: `Lab/Resources/arm.obj` and the model `Lab.Swing`. Simulate it, choose **3D**, pause at about 0.4 s and turn the view so that the paddle is seen from the side and a little from above.
> **Crop:** the 3D view with its transport bar.
> **Alt:** An orange arm that ends in a flat paddle, hanging from a red joint in a 3D view.
> **Caption:** The arm is drawn from the file and moves with the body.

## Make the file

The model needs a package, so that it can name the file from there. In a folder of your own, make a package `Lab` with **New package…** in **Files**. Then save the text below as `arm.obj` in a new folder `Resources` inside `Lab`, with any text editor.

```text
# an arm with a paddle at its end, in millimetres
# the bar: 0 to 300 along x, 30 wide, 20 thick
v 0 -15 -10
v 300 -15 -10
v 300 15 -10
v 0 15 -10
v 0 -15 10
v 300 -15 10
v 300 15 10
v 0 15 10
f 1 4 3 2
f 5 6 7 8
f 1 2 6 5
f 3 4 8 7
f 1 5 8 4
f 2 3 7 6
# the paddle: 300 to 400 along x, 100 wide
v 300 -50 -10
v 400 -50 -10
v 400 50 -10
v 300 50 -10
v 300 -50 10
v 400 -50 10
v 400 50 10
v 300 50 10
f 9 12 11 10
f 13 14 15 16
f 9 10 14 13
f 11 12 16 15
f 9 13 16 12
f 10 11 15 14
```

This is the OBJ format. A line that starts with `v` is a corner, with its x, y and z. A line that starts with `f` is a face, and names its corners by their place in the list, from 1.

## Use it in a model

Press {kbd}`Ctrl Shift N`, type the name `Swing`, choose `Lab` under **package** and press **Create class**. In the **Text** view, put this in place of the text and save with {kbd}`Ctrl S`:

```modelica
within Lab;
model Swing "An arm that swings, drawn from a file"
  inner Modelica.Mechanics.MultiBody.World world;
  Modelica.Mechanics.MultiBody.Joints.Revolute joint(phi(start = 0, fixed = true),
    w(start = 0, fixed = true));
  Modelica.Mechanics.MultiBody.Parts.BodyShape arm(r = {0.4, 0, 0},
    r_CM = {0.3, 0, 0}, m = 0.5, animateSphere = false,
    shapeType = "modelica://Lab/Resources/arm.obj", extra = 1,
    length = 0.001, width = 0.001, height = 0.001,
    color = {200, 90, 40});
equation
  connect(world.frame_b, joint.frame_a);
  connect(joint.frame_b, arm.frame_a);
  annotation(experiment(StopTime = 3));
end Swing;
```

Press {kbd}`Ctrl R`, then choose **3D**. An orange arm with a paddle swings from level to level on the other side and back. For the angle itself, tick `phi` under **joint** in the list.

## Name the file

`shapeType` is the address of the file. `modelica://Lab/Resources/arm.obj` starts with the name of a package and goes on from its folder, so the model still finds the file when you move or share the package. An address that starts with `file://`, or a full path, names a file anywhere on your computer. A path such as `Resources/arm.obj` alone isn't found.

## Set the size

`extra` says what the numbers in the file are.

| `extra` | The numbers in the file |
| --- | --- |
| `1` | They are multiplied by `length` along x, `width` along y and `height` along z. A file in millimetres takes `0.001` for all three |
| `0` | They are metres, and `length`, `width` and `height` don't count |

The file's origin stands where the shape of the part begins, here at the joint.

## Turn it the right way

The x of the file goes along `lengthDirection` of the part, and its y along `widthDirection`. A `BodyShape` takes the first from `r`, here along x, and the second points up. So a file that was drawn with y up fits as it is. For a file that was drawn with z up, add `widthDirection = {0, 0, -1}`.

## Kinds of files

| File | How it is drawn |
| --- | --- |
| STL | In the colour of the part |
| OBJ | With its materials and their pictures, which lie beside it or in a folder below it |
| PLY, GLB, glTF | With their colours |
| Any other, such as DXF | As a box of the part's size |

A file with no colours of its own takes the `color` of the part. A file can have up to 200 MB and three million triangles.

A [[guides/share/export-a-station|station]] takes the files with it, so its 3D scene in Simplicial shows the same shapes. In a [[guides/share/work-in-a-shared-hub|shared hub]], guests see the files that are in the hub or in an installed library.

## Troubleshooting

When a file can't be drawn, a line in the **Log** of the Console says why. The key with the terminal sign at the top right opens it.

| Problem | Cause and fix |
| --- | --- |
| *arm.shape1 isn't drawn from modelica://Lab/Resources/am.obj: no file is there* | The address is wrong, or the file isn't where it says. |
| *arm.shape1 is drawn as a box and not from modelica://Lab/Resources/arm.dxf: it is no 3D file of a kind shown here (STL, OBJ, PLY, GLB or glTF)* | Save the shape in one of these kinds. |
| The part isn't seen, and the log says nothing | `extra` is 0 and the file is in millimetres, so the shape is a thousand times too large. Set `extra = 1` and the three sizes to `0.001`. |
| The shape lies on its side | The file was drawn with z up. Add `widthDirection = {0, 0, -1}`. |
| *Export failed*, with the line *isn't drawn from …* | A station needs every file that its shapes name. Put the file back, or correct the address. |

## See also

- **Topics:** [[guides/see-results/view-in-3d|Watch a model in 3D]], [[guides/share/export-a-station|Export a station]]
- **Reference:** [[reference/export-station|Station export]]
