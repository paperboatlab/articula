model RC
  Modelica.Electrical.Analog.Sources.ConstantVoltage V1(V = 5) annotation(
    Placement(transformation(origin = {-60, 0}, extent = {{-10, -10}, {10, 10}}, rotation = -90)));
  Modelica.Electrical.Analog.Basic.Resistor R1(R = 2000) annotation(
    Placement(transformation(origin = {0, 40}, extent = {{-10, -10}, {10, 10}})));
  Modelica.Electrical.Analog.Basic.Capacitor C1(C = 0.001, v(start = 0, fixed = true)) annotation(
    Placement(transformation(origin = {60, 0}, extent = {{-10, -10}, {10, 10}}, rotation = -90)));
  Modelica.Electrical.Analog.Basic.Ground G1 annotation(
    Placement(transformation(origin = {-60, -60}, extent = {{-10, -10}, {10, 10}})));
  Modelica.Electrical.Analog.Sensors.VoltageSensor v annotation(
    Placement(transformation(origin = {110, 0}, extent = {{-10, -10}, {10, 10}}, rotation = -90)));
equation
  connect(R1.p, V1.p) annotation(Line(points = {{-10, 40}, {-60, 40}, {-60, 10}}, color = {0, 0, 255}));
  connect(C1.p, R1.n) annotation(Line(points = {{60, 10}, {60, 40}, {10, 40}}, color = {0, 0, 255}));
  connect(V1.n, C1.n) annotation(Line(points = {{-60, -10}, {-60, -30}, {60, -30}, {60, -10}}, color = {0, 0, 255}));
  connect(V1.n, G1.p) annotation(Line(points = {{-60, -10}, {-60, -50}}, color = {0, 0, 255}));
  connect(C1.p, v.p);
end RC;
