model CoffeeParts "The same cup, made of parts from the library"
  Modelica.Thermal.HeatTransfer.Components.HeatCapacitor coffee(
    C = 1050, T(start = 363.15, fixed = true)) annotation(Placement(transformation(origin = {-50,0}, extent = {{-10,-10},{10,10}}, rotation = 90)));
  Modelica.Thermal.HeatTransfer.Components.ThermalConductor cup(G = 1.75) annotation(Placement(transformation(origin = {0,0}, extent = {{-10,-10},{10,10}})));
  Modelica.Thermal.HeatTransfer.Sources.FixedTemperature room(T = 293.15) annotation(Placement(transformation(origin = {50,0}, extent = {{-10,-10},{10,10}}, rotation = 180)));
equation
  connect(coffee.port, cup.port_a);
  connect(cup.port_b, room.port);
end CoffeeParts;
