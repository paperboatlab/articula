model Coffee "A cup of coffee cools down to the temperature of the room"
  parameter Real T_room = 20 "Temperature of the room in °C";
  parameter Real tau = 600 "Time constant of the cup in s";
  Real T(start = 90, fixed = true) "Temperature of the coffee in °C";
equation
  der(T) = (T_room - T) / tau;
end Coffee;
