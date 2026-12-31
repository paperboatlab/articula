model SpeedControl "A PI controller holds a loaded shaft at a speed set point, its torque limited"
  parameter Modelica.Units.SI.AngularVelocity w_ref = 10 "Speed set point";
  Modelica.Blocks.Sources.Step setpoint(height = w_ref, startTime = 0.5, y(unit = "rad/s")) annotation(
    Placement(transformation(origin = {-130, 0}, extent = {{-10, -10}, {10, 10}})));
  Modelica.Blocks.Continuous.LimPID pi(controllerType = Modelica.Blocks.Types.SimpleController.PI, k = 2, Ti = 0.2, yMax = 5, initType = Modelica.Blocks.Types.Init.InitialState) annotation(
    Placement(transformation(origin = {-70, 0}, extent = {{-10, -10}, {10, 10}})));
  Modelica.Mechanics.Rotational.Sources.Torque torque annotation(
    Placement(transformation(origin = {-10, 0}, extent = {{-10, -10}, {10, 10}})));
  Modelica.Mechanics.Rotational.Components.Inertia inertia(J = 0.5, phi(start = 0, fixed = true), w(start = 0, fixed = true)) annotation(
    Placement(transformation(origin = {50, 0}, extent = {{-10, -10}, {10, 10}})));
  Modelica.Mechanics.Rotational.Components.Damper friction(d = 0.2) annotation(
    Placement(transformation(origin = {120, 0}, extent = {{-10, -10}, {10, 10}})));
  Modelica.Mechanics.Rotational.Components.Fixed fixed annotation(
    Placement(transformation(origin = {180, 0}, extent = {{-10, -10}, {10, 10}})));
  Modelica.Mechanics.Rotational.Sensors.SpeedSensor speed annotation(
    Placement(transformation(origin = {50, -60}, extent = {{-10, -10}, {10, 10}}, rotation = -90)));
equation
  connect(setpoint.y, pi.u_s);
  connect(pi.y, torque.tau);
  connect(torque.flange, inertia.flange_a);
  connect(inertia.flange_b, friction.flange_a);
  connect(friction.flange_b, fixed.flange);
  connect(inertia.flange_b, speed.flange);
  connect(speed.w, pi.u_m);
  annotation(
    uses(Modelica(version = "4.1.0")),
    experiment(StopTime = 5, Interval = 0.01),
    Documentation(info = "<html><p>A feedback loop from MSL blocks: the set point steps at 0.5 s, the PI's torque saturates at 5 N.m while the shaft spins up, then settles at the set point (anti-windup).</p></html>"));
end SpeedControl;
