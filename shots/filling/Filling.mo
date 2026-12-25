model Filling "A tank fed with a measured flow"
  Tank tank;
  Modelica.Blocks.Sources.CombiTimeTable inflow(tableOnFile = false, table = [0, 0.010; 180, 0.004; 360, 0.012; 480, 0.006; 600, 0.006], columns = {2}, smoothness = Modelica.Blocks.Types.Smoothness.ConstantSegments) annotation(
    Placement(visible = true, transformation(origin = {-80, 80}, extent = {{-10, -10}, {10, 10}})));
equation
connect(inflow.y[1], tank.q_in);
end Filling;
