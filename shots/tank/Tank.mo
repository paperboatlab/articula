model Tank "A tank with a pump and a drain"
  parameter Real A = 0.5 "Area of the base in m2";
  parameter Real k = 0.01 "Size of the drain";
  Modelica.Blocks.Interfaces.RealInput q_in "Flow from the pump in m3/s";
  Modelica.Blocks.Interfaces.RealOutput h(start = 0, fixed = true) "Level in m";
equation
  A * der(h) = q_in - k * sqrt(max(h, 0));
  annotation(Icon(graphics = {
    Rectangle(extent = {{-60, -80}, {60, 10}}, pattern = LinePattern.None,
      fillColor = {2, 132, 199}, fillPattern = FillPattern.Solid),
    Line(points = {{-60, 80}, {-60, -80}, {60, -80}, {60, 80}}, thickness = 1)}));
end Tank;
