within Basics.Interfaces;
partial model TwoPort
  "A base for components with an inlet and an outlet."

  FluidPort port_a annotation(Placement(transformation(extent = {{-110, -10}, {-90, 10}})));
  FluidPort port_b annotation(Placement(transformation(extent = {{90, -10}, {110, 10}})));

equation
  port_a.m_flow + port_b.m_flow = 0;

  annotation(Documentation(info = "<html><p>Subclasses add the pressure relation and the flow.</p></html>"));
end TwoPort;
