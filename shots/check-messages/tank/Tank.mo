model Tank "A tank with a hole in its floor"
  parameter Real A = 1 "Area of the base in m2";
  parameter Real k = 0.04 "Size of the hole";
  Real h(start = 1, fixed = true) "Level in m";
  Real q_in "Flow in, in m3/s";
  Real q_out "Flow out, in m3/s";
equation
  A * der(h) = q_in - q_out;
  q_in = 0.05;
  q_out = k * sqrt(H);
end Tank;
