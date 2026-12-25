model DCMotor "A DC motor on a 10 V step, driving a load through an elastic shaft"
  parameter Modelica.Units.SI.Resistance R = 1 "Armature resistance";
  parameter Modelica.Units.SI.Inductance L = 0.05 "Armature inductance";
  parameter Real k(unit = "N.m/A") = 0.5 "Motor constant";
  parameter Modelica.Units.SI.Inertia J_motor = 0.01 "Rotor inertia";
  parameter Modelica.Units.SI.Inertia J_load = 0.05 "Load inertia";
  parameter Modelica.Units.SI.RotationalSpringConstant c = 10 "Shaft stiffness";
  parameter Modelica.Units.SI.RotationalDampingConstant d = 1 "Shaft damping";
  Modelica.Electrical.Analog.Sources.StepVoltage source(V = 10, startTime = 0.1) annotation(
    Placement(transformation(origin = {-150, -20}, extent = {{-10, -10}, {10, 10}}, rotation = -90)));
  Modelica.Electrical.Analog.Basic.Resistor resistor(R = R) annotation(
    Placement(transformation(origin = {-105, 30}, extent = {{-10, -10}, {10, 10}})));
  Modelica.Electrical.Analog.Basic.Inductor inductor(L = L, i(start = 0, fixed = true)) annotation(
    Placement(transformation(origin = {-55, 30}, extent = {{-10, -10}, {10, 10}})));
  Modelica.Electrical.Analog.Basic.RotationalEMF emf(k = k) annotation(
    Placement(transformation(origin = {0, -20}, extent = {{-10, -10}, {10, 10}})));
  Modelica.Electrical.Analog.Basic.Ground ground annotation(
    Placement(transformation(origin = {-150, -70}, extent = {{-10, -10}, {10, 10}})));
  Modelica.Mechanics.Rotational.Components.Inertia rotor(J = J_motor) annotation(
    Placement(transformation(origin = {50, -20}, extent = {{-10, -10}, {10, 10}})));
  Modelica.Mechanics.Rotational.Components.SpringDamper shaft(c = c, d = d) annotation(
    Placement(transformation(origin = {100, -20}, extent = {{-10, -10}, {10, 10}})));
  Modelica.Mechanics.Rotational.Components.Inertia load(J = J_load, phi(start = 0, fixed = true), w(start = 0, fixed = true)) annotation(
    Placement(transformation(origin = {150, -20}, extent = {{-10, -10}, {10, 10}})));
  Modelica.Mechanics.Rotational.Sensors.SpeedSensor speed annotation(
    Placement(transformation(origin = {200, -20}, extent = {{-10, -10}, {10, 10}})));
equation
  connect(source.p, resistor.p);
  connect(resistor.n, inductor.p);
  connect(inductor.n, emf.p);
  connect(emf.n, source.n);
  connect(ground.p, source.n);
  connect(emf.flange, rotor.flange_a);
  connect(rotor.flange_b, shaft.flange_a);
  connect(shaft.flange_b, load.flange_a);
  connect(load.flange_b, speed.flange);
  annotation(
    uses(Modelica(version = "4.1.0")),
    experiment(StopTime = 2, Interval = 0.004),
    Documentation(info = "<html><p>Electrical and rotational MSL parts in one model: the armature circuit's EMF turns the rotor; the shaft's spring-damper carries it to the load. The DC drive of Articula's station export, standalone.</p></html>"));
end DCMotor;
