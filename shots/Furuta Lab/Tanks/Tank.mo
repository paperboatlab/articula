within Tanks;

model Tank "An open tank with an opening at its floor"
  parameter Real A(unit = "m2") = 1 "Area of the base";
  parameter Real h0(unit = "m") = 1 "Level at the start";
  Tanks.Port port annotation(
    Placement(visible = true, transformation(origin = {80, -60}, extent = {{-10, -10}, {10, 10}}), iconTransformation(extent = {{-10, -110}, {10, -90}})));
  Real h(unit = "m", start = h0, fixed = true) "Level";
equation
  A*der(h) = port.q;
  port.p = 1000*9.81*h;
  annotation(
    Icon(coordinateSystem(extent = {{-100, -100}, {100, 100}}), graphics = {Rectangle(extent = {{-70, -90}, {70, 80}}, lineColor = {0, 0, 0}, fillColor = {255, 255, 255}, pattern = LinePattern.Solid, fillPattern = FillPattern.None, lineThickness = 0.25, radius = 0), Rectangle(extent = {{-70, -90}, {70, 0}}, lineColor = {0, 0, 0}, fillColor = {2, 132, 199}, pattern = LinePattern.Solid, fillPattern = FillPattern.Solid, lineThickness = 0.25, radius = 0)}));
end Tank;
