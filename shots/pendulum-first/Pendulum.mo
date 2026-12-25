model Pendulum "A bar that swings on a joint"
  inner Modelica.Mechanics.MultiBody.World world annotation(Placement(transformation(origin = {-50,0}, extent = {{-10,-10},{10,10}})));
  Modelica.Mechanics.MultiBody.Joints.Revolute joint(
    phi(start = 0, fixed = true), w(start = 0, fixed = true)) annotation(Placement(transformation(origin = {0,0}, extent = {{-10,-10},{10,10}})));
  Modelica.Mechanics.MultiBody.Parts.BodyBox arm(
    r = {0.5, 0, 0}, width = 0.06) annotation(Placement(transformation(origin = {50,0}, extent = {{-10,-10},{10,10}})));
equation
  connect(world.frame_b, joint.frame_a);
  connect(joint.frame_b, arm.frame_a);
end Pendulum;
