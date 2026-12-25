model Pendulum "An arm on the shaft of a motor, standing up"
  parameter Real m = 0.5 "Mass in kg";
  parameter Real l = 0.4 "Length in m";
  parameter Real d = 0.02 "Friction in N.m.s";
  Modelica.Blocks.Interfaces.RealInput tau "Torque of the motor in N.m";
  Modelica.Blocks.Interfaces.RealOutput phi(start = 0, fixed = true) "Angle from upright in rad";
  Real w(start = 0, fixed = true) "Speed in rad/s";
equation
  der(phi) = w;
  m * l^2 * der(w) = m * 9.81 * l * sin(phi) - d * w + tau;
end Pendulum;
