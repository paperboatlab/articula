model BouncingBall "A ball that bounces on the floor and comes to rest"
  parameter Real e = 0.7 "Part of the speed that is left after a bounce";
  Real h(start = 1, fixed = true) "Height in m";
  Real v(start = 0, fixed = true) "Speed in m/s, up is positive";
  Boolean flying(start = true, fixed = true) "The ball still bounces";
equation
  der(h) = v;
  der(v) = if flying then -9.81 else 0;
  when h <= 0 then
    flying = -e * pre(v) > 0.05;
    reinit(v, if flying then -e * pre(v) else 0);
  end when;
end BouncingBall;
