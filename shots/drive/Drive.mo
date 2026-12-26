model Drive "A drive whose speed goes over a bus"
  Modelica.Mechanics.Rotational.Components.Inertia load(J = 0.1) annotation(Placement(transformation(origin = {-60, 40}, extent = {{-10, -10}, {10, 10}})));
  Modelica.Mechanics.Rotational.Sensors.SpeedSensor sensor annotation(Placement(transformation(origin = {-20, 40}, extent = {{-10, -10}, {10, 10}})));
  Modelica.Blocks.Math.Feedback error annotation(Placement(transformation(origin = {80, 20}, extent = {{-10, -10}, {10, 10}})));
  DriveBus bus annotation(Placement(transformation(origin = {30, 40}, extent = {{-10, -10}, {10, 10}})));
equation
  connect(load.flange_b, sensor.flange);
  connect(sensor.w, bus.speed);
end Drive;
