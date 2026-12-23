# Make two tanks and a pipe

Two tanks stand side by side, and a pipe joins them at the floor. You write the tank and the pipe yourself, give them icons, and wire them on a diagram like parts of a library. The water runs from the fuller tank to the other until both levels are the same.

> [!note] Picture: articula-two-tanks-diagram
> **Shows:** two tanks joined by a pipe, with icons drawn in the Icon view.
> **State:** the finished model `Tanks.TwoTanks` of this page in the **Diagram** view, fitted; nothing selected.
> **Crop:** 16:10, the diagram.
> **Place:** Also in `tutorials/index.md`, table *Tutorials*, column 3.
> **Alt:** The diagram of two tanks joined by a pipe.
> **Caption:** The finished model: two tanks and a pipe, each written on this page.

## Make a package

Parts that belong together go into a package.

1. Open an empty folder with {kbd}`Ctrl Shift O`, for example `water`.
2. Choose {menu}`Model > New package…`, type `Tanks` and press **Create**.

Files shows the package `Tanks`. On the disk it is a folder of that name, and each class that follows is a file in it.

## Write the opening

First decide how parts touch. Where water flows from one part into another, two things matter: its pressure, and how much of it flows. In Modelica this is a **connector**.

1. In Files, right-click `Tanks` and choose **New class…**.
2. Type `Port`, choose the kind **connector** and press **Create class**.
3. Choose **Text** and replace the text with this:

```modelica
within Tanks;

connector Port "An opening for water"
  Real p(unit = "Pa") "Pressure above that of the air";
  flow Real q(unit = "m3/s") "Flow into the part";
end Port;
```

The word `flow` makes the difference. When two openings are wired, their pressures become equal, and their flows add up to zero: what leaves one part enters the other.

## Write the tank

Make a class `Tank` of the kind **model** in the same way, with this text:

```modelica
within Tanks;

model Tank "An open tank with an opening at its floor"
  parameter Real A(unit = "m2") = 1 "Area of the base";
  parameter Real h0(unit = "m") = 1 "Level at the start";
  Port port;
  Real h(unit = "m", start = h0, fixed = true) "Level";
equation
  A * der(h) = port.q;
  port.p = 1000 * 9.81 * h;
end Tank;
```

The first equation says that water flowing in raises the level. The second is the pressure at the floor under a column of water: density times gravity times height.

Save it with {kbd}`Ctrl S`. The notch says **balanced**, 3 equations for 3 unknowns.

## Write the pipe

The third class is the model `Pipe`:

```modelica
within Tanks;

model Pipe "A pipe that resists the flow"
  parameter Real R(unit = "Pa.s/m3") = 1e6 "Resistance";
  Port a;
  Port b;
equation
  a.q = (a.p - b.p) / R;
  a.q + b.q = 0;
end Pipe;
```

The larger the difference in pressure, the more water flows. And as nothing stays in the pipe, what enters at `a` leaves at `b`.

## Give them icons

Without an icon, a part is a plain tile on a diagram. Open `Tank` and choose **Icon** at the top right:

1. Choose **rect** in the panel at the right and drag a tall rectangle: the wall of the tank.
2. Drag a second one over its lower half, and give it a blue **fill**: the water.
3. Drag `port`, the small square at the edge, to the bottom.
4. Press **Save**.

Do the same for `Pipe`, with one flat blue rectangle from the left edge to the right one, `a` at the left and `b` at the right.

## Build the model

Make a class `TwoTanks` of the kind **model** in the package. Choose **Text**, take out the variable `x` and its equation, and save. Then choose **Diagram**:

1. Press {kbd}`/`, type `Tank` and press {kbd}`Enter`. The tank is called `T1`. Drag it to the left.
2. Place a second one, `T2`, at the right, and a `Pipe`, `P1`, between them, a little lower.
3. Drag a wire from the opening of `T1` to the left end of `P1`, and one from its right end to `T2`.
4. Click `T1` and type `2` for `h0`: this tank is filled to two metres.
5. Click `T2`, and type `2` for `A` and `0.5` for `h0`: it is twice as wide, with half a metre of water.

The notch says **balanced**, with 10 equations for 10 unknowns.

## Let the water run

1. Open the notch and type `300` as the stop time.
2. Press {kbd}`Ctrl R`.
3. Tick `h` under `T1` and `h` under `T2`.

> [!note] Picture: articula-two-tanks-plot
> **Shows:** the levels of the two tanks meeting.
> **State:** `Tanks.TwoTanks` run once to 300 s; `T1.h` and `T2.h` ticked; the panel on **Plots**.
> **Crop:** the Simulate panel.
> **Alt:** A plot of two levels that meet.
> **Caption:** The water runs from the fuller tank to the other until the levels are equal.

At first 15 litres run through the pipe each second. After a minute the levels are at 1.41 m and 0.79 m, and as the difference shrinks, so does the flow. After five minutes both stand at one metre.

You can check that by hand. There are 1 m² · 2 m + 2 m² · 0.5 m = 3 m³ of water, on 3 m² of floor.

## Go on from here

- Add a third tank with a second pipe at `T2`. A connector takes as many wires as you like.
- Give the pipe a valve: a parameter `opening` between 0 and 1 that the flow is multiplied with.
- [[guides/organise/make-a-package|Make a package]] of the three classes, and use them in every folder.

## See also

- **Topics:** [[guides/write/make-a-class|Make a model or another class]], [[guides/write/draw-an-icon|Draw an icon]]
- **Concepts:** [[concepts/models-and-text|Models and text]], [[concepts/balance|Balanced models]]
