within Lab;
model Swing "An arm that swings, drawn from a file"
  inner Modelica.Mechanics.MultiBody.World world;
  Modelica.Mechanics.MultiBody.Joints.Revolute joint(phi(start = 0, fixed = true),
    w(start = 0, fixed = true));
  Modelica.Mechanics.MultiBody.Parts.BodyShape arm(r = {0.4, 0, 0},
    r_CM = {0.3, 0, 0}, m = 0.5, animateSphere = false,
    shapeType = "modelica://Lab/Resources/arm.obj", extra = 1,
    length = 0.001, width = 0.001, height = 0.001,
    color = {200, 90, 40});
equation
  connect(world.frame_b, joint.frame_a);
  connect(joint.frame_b, arm.frame_a);
  annotation(experiment(StopTime = 3));
end Swing;
