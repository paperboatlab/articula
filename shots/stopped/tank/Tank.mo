model Tank "A tank that fills"
  parameter Real A = 1 "Area of the base in m2";
  parameter Real h_max = 2 "Height of the wall in m";
  parameter Real q_in = 0.05 "Flow in, in m3/s";
  Real h(start = 0.5, fixed = true) "Level in m";
equation
  A * der(h) = q_in;
  assert(h <= h_max, "The tank overflows");
end Tank;
