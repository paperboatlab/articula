within Tanks;

model Pipe "A pipe that resists the flow"
  parameter Real R(unit = "Pa.s/m3") = 1e6 "Resistance";
  Tanks.Port a annotation(
    Placement(visible = true, transformation(origin = {80, -60}, extent = {{-10, -10}, {10, 10}}), iconTransformation(extent = {{-110, -10}, {-90, 10}})));
  Tanks.Port b annotation(
    Placement(visible = true, transformation(origin = {180, -60}, extent = {{-10, -10}, {10, 10}}), iconTransformation(extent = {{90, -10}, {110, 10}})));
equation
  a.q = (a.p - b.p)/R;
  a.q + b.q = 0;
  annotation(
    Icon(coordinateSystem(extent = {{-100, -100}, {100, 100}}), graphics = {Rectangle(extent = {{-100, -20}, {100, 20}}, lineColor = {0, 0, 0}, fillColor = {2, 132, 199}, pattern = LinePattern.Solid, fillPattern = FillPattern.Solid, lineThickness = 0.25, radius = 0)}));
end Pipe;
