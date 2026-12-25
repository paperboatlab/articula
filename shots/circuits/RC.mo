model RC
  Modelica.Electrical.Analog.Sources.ConstantVoltage V1(V = 5) annotation(
    Placement(visible = true, transformation(origin = {60, -160}, extent = {{-10, -10}, {10, 10}}, rotation = 270.0)));
  Modelica.Electrical.Analog.Basic.Resistor R1(R = 1000) annotation(
    Placement(visible = true, transformation(origin = {160, -80}, extent = {{-10, -10}, {10, 10}})));
  Modelica.Electrical.Analog.Basic.Capacitor C1(C = 0.001, v(start = 0, fixed = true)) annotation(
    Placement(visible = true, transformation(origin = {250, -160}, extent = {{-10, -10}, {10, 10}}, rotation = 270.0)));
  Modelica.Electrical.Analog.Basic.Ground G1 annotation(
    Placement(visible = true, transformation(origin = {60, -250}, extent = {{-10, -10}, {10, 10}})));
equation
  connect(R1.p, V1.p);
  connect(C1.p, R1.n);
  connect(V1.n, C1.n);
  connect(V1.n, G1.p);
end RC;
