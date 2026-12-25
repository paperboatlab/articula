# Build a pendulum in 3D

A bar hangs on a joint and swings. You put it together from three parts of the library that know how bodies move in space, watch it in 3D, and then slow it down with a damper.

> [!note] Picture: articula-pendulum-view
> **Shows:** a pendulum in 3D, on its way down.
> **State:** the model `Pendulum` at the end of the page, run once; the **3D** view, paused with the arm to the left and below the joint, the view as it opens; the transport bar visible.
> **Crop:** 16:10, the 3D view.
> **Place:** Also in `tutorials/index.md`, table *Tutorials*, second row, column 1, and in `index.md`, table *Featured examples*, column 2.
> **Alt:** A pendulum in the 3D view, a bar on a joint.
> **Caption:** The pendulum of this page: a bar that hangs on a joint and swings.

## Before you start

You need the Modelica Standard Library: [[guides/organise/manage-libraries|Install Modelica libraries]].

## Name the parts

1. Open a folder and press {kbd}`Ctrl N`. Type `Pendulum` and choose **Create**.
2. Choose **Text** at the top right, replace the text with this and press {kbd}`Ctrl S`:

```modelica
model Pendulum "A bar that swings on a joint"
  inner Modelica.Mechanics.MultiBody.World world;
  Modelica.Mechanics.MultiBody.Joints.Revolute joint(
    phi(start = 0, fixed = true), w(start = 0, fixed = true));
  Modelica.Mechanics.MultiBody.Parts.BodyBox arm(
    r = {0.5, 0, 0}, width = 0.06);
end Pendulum;
```

You could have dragged the parts onto the diagram as in [[tutorials/rc-circuit|Build an RC circuit from parts]]. Written like this, they have good names from the start.

- `world` holds the origin of all coordinates and gravity, which pulls down along y. The word `inner` lets the other parts find it.
- `joint` lets things turn about one axis, here z, the one that points at you. The start values say that it begins at the angle 0 and at rest.
- `arm` is a bar of steel. `r` leads from one end to the other: half a metre along x. It is 6 cm wide and high, and weighs 14 kg.

## Wire them

Choose **Diagram**. The three parts stand in a row. Draw two wires:

1. From the right connector of `world` to the left one of `joint`.
2. From the right connector of `joint` to the left one of `arm`.

> [!note] Picture: articula-pendulum-diagram
> **Shows:** the parts of the pendulum, wired.
> **State:** `Pendulum` at the end of the first stage in the **Diagram** view, fitted; nothing selected.
> **Crop:** the diagram.
> **Alt:** The diagram of a pendulum: the world, a joint and a body.
> **Caption:** The world, a joint and a body: three parts make a pendulum.

A wire between such parts is a rigid joint. The left side of the joint can't move, because it sits on the world, and the arm moves with its right side.

## Let it swing

1. Point at the notch and type `5` in the **stop** field.
2. Press {kbd}`Ctrl R`.
3. When the run is done, choose **3D** at the top right.

The arm falls from the horizontal, swings through and comes up on the other side, just as high. {kbd}`Space` stops it and starts it again. Drag to look from another side.

For the numbers, look at the list below the plot. Articula has ticked three accelerations of the arm there. They belong to the end at the joint, which doesn't move, so untick them under `arm`, and tick `phi` under `joint`. The angle goes from 0 to −3.14 rad, half a turn, and back in 1.37 seconds, again and again, because nothing takes energy away. It is negative because a turn from x towards y counts as positive, and the arm falls the other way.

## Slow it down

Friction acts between the two sides of the joint. The joint shows its axle only when you ask for it:

1. Choose **Diagram** and double-click `joint`. Turn on `useAxisFlange` and press **OK**. The joint has two more connectors now, at its top: `support` at the left and `axis` at the right.
2. Search for `Damper` in the **Library** tab, and drag the card that says `Mechanics.Rotational` to a place above the joint. The part is called `D1`.
3. Wire its left side to `support` and its right side to `axis`.
4. Click `D1` and change `d` to `1`.
5. Point at the notch, type `10` in the **stop** field and press {kbd}`Ctrl R`.

The arm still swings through, but only to −2.72 rad, which is −156°, and each swing is smaller than the last:

![[data/pendulum.csv]]

*The angle `phi` of the joint, swinging free and with the damper.*

After ten seconds it hangs almost straight down, at −1.59 rad or −91°.

This is the model you have built, without the places on the diagram:

```modelica
model Pendulum "A bar that swings on a joint"
  inner Modelica.Mechanics.MultiBody.World world;
  Modelica.Mechanics.MultiBody.Joints.Revolute joint(
    phi(start = 0, fixed = true), w(start = 0, fixed = true),
    useAxisFlange = true);
  Modelica.Mechanics.MultiBody.Parts.BodyBox arm(
    r = {0.5, 0, 0}, width = 0.06);
  Modelica.Mechanics.Rotational.Components.Damper D1(d = 1);
equation
  connect(world.frame_b, joint.frame_a);
  connect(joint.frame_b, arm.frame_a);
  connect(joint.support, D1.flange_a);
  connect(joint.axis, D1.flange_b);
end Pendulum;
```

## Go on from here

- Hang a second joint and a second arm on the free end of the first. The example *05 Double pendulum* is that model: [[guides/organise/open-examples|Open an example]].
- Put a motor in place of the damper. The parts of `Mechanics.Rotational` and of `Electrical` fit onto the same axle.
- Take the pendulum to Simplicial. A station needs something that can be seen from outside, so add an output for the angle in the **Text** view, in a line above `equation`: `Modelica.Blocks.Interfaces.RealOutput phi = joint.phi;`. Then go on as in [[tutorials/station-for-simplicial|Control a model in Simplicial]]. The arm swings in the 3D scene there too, and the angle it starts from is a property, `joint_phi_start`.

## See also

- **Topics:** [[guides/see-results/view-in-3d|Watch a model in 3D]], [[guides/write/set-parameters|Set the parameters of a part]]
- **Concepts:** [[concepts/libraries|Libraries]]
