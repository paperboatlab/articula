within Tanks;

model TwoTanks "Two tanks joined by a pipe"
  Tank T1(h0 = 2) annotation(
    Placement(visible = true, transformation(origin = {30, 10}, extent = {{-10, -10}, {10, 10}})));
  Tank T2(A = 2, h0 = 0.5) annotation(
    Placement(visible = true, transformation(origin = {230, 10}, extent = {{-10, -10}, {10, 10}})));
  Pipe P1 annotation(
    Placement(visible = true, transformation(origin = {130, -60}, extent = {{-10, -10}, {10, 10}})));
equation
  connect(P1.a, T1.port);
  connect(T2.port, P1.b);
end TwoTanks;
