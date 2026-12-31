model RC
  Modelica.Electrical.Analog.Sources.ConstantVoltage source(V = 5) annotation(
    Placement(transformation(origin = {-60, 0}, extent = {{-10, -10}, {10, 10}}, rotation = -90)));
  Modelica.Electrical.Analog.Basic.Resistor resistor(R = 1000) annotation(
    Placement(transformation(origin = {-50, 6}, extent = {{-10, -10}, {10, 10}})));
  Modelica.Electrical.Analog.Basic.Capacitor capacitor(C = 0.001) annotation(
    Placement(transformation(origin = {-44, 2}, extent = {{-10, -10}, {10, 10}}, rotation = -90)));
  Modelica.Electrical.Analog.Basic.Ground ground annotation(
    Placement(transformation(origin = {-58, -12}, extent = {{-10, -10}, {10, 10}})));
equation
  connect(source.p, resistor.p) annotation(Line(points = {{-60, 10}, {-60, 6}}, color = {0, 0, 255}));
  connect(resistor.n, capacitor.p) annotation(Line(points = {{-40, 6}, {-44, 12}}, color = {0, 0, 255}));
  connect(capacitor.n, source.n) annotation(Line(points = {{-44, -8}, {-60, -10}}, color = {0, 0, 255}));
  connect(source.n, ground.p) annotation(Line(points = {{-60, -10}, {-58, -2}}, color = {0, 0, 255}));
end RC;
