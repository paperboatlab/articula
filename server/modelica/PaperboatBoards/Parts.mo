within PaperboatBoards;
package Parts "What a board's pins are wired to, and the pin itself"
  model Pin "One pin of a board"
    parameter Modelica.Units.SI.Voltage volts = 5 "Of the board";
    parameter Modelica.Units.SI.Current amps = 0.02 "That a pin can give";
    parameter Boolean analog = false "A station reads it as analogRead does, not as digitalRead";
    Modelica.Electrical.Analog.Interfaces.PositivePin p;
    Modelica.Electrical.Analog.Interfaces.NegativePin n "The board's ground";
    // no current limit and no readings here: each makes a step of a station several times as dear
    Real drive = -1 "0 to 1: that share of volts (PWM by its mean); -1: open; -2: input with pull-up";
  protected
    parameter Modelica.Units.SI.Resistance R = 0.1*volts/amps "Inside a driven pin";
    parameter Modelica.Units.SI.Resistance Ropen = 1e7 "From an open pin to ground";
    parameter Modelica.Units.SI.Resistance Rpull = 35000 "The pull-up";
    Modelica.Units.SI.Voltage v;
    Modelica.Units.SI.Current i "Out of the pin";
    // the pin is a source E behind a resistance inside; g is R over that resistance
    Real g;
    Modelica.Units.SI.Voltage E;
  equation
    v = p.v - n.v;
    i = -p.i;
    p.i + n.i = 0;
    g = noEvent(if drive > -0.5 then 1.0 elseif drive > -1.5 then R/Ropen else R/Rpull);
    E = volts*noEvent(if drive > -0.5 then max(0.0, min(1.0, drive)) elseif drive > -1.5 then 0.0 else 1.0);
    g*(v - E) + R*i = 0;
  end Pin;

  model Driver "Motor driver (H-bridge): each output is supply x its input / logic"
    parameter Modelica.Units.SI.Voltage supply = 12 "Of the motor";
    parameter Modelica.Units.SI.Voltage logic = 5 "An input at this gives the full supply";
    Modelica.Electrical.Analog.Interfaces.PositivePin in1
      annotation(Placement(transformation(extent = {{-110, 30}, {-90, 50}})));
    Modelica.Electrical.Analog.Interfaces.PositivePin in2
      annotation(Placement(transformation(extent = {{-110, -50}, {-90, -30}})));
    Modelica.Electrical.Analog.Interfaces.PositivePin out1
      annotation(Placement(transformation(extent = {{90, 30}, {110, 50}})));
    Modelica.Electrical.Analog.Interfaces.PositivePin out2
      annotation(Placement(transformation(extent = {{90, -50}, {110, -30}})));
    Modelica.Electrical.Analog.Interfaces.NegativePin GND
      annotation(Placement(transformation(extent = {{-10, -110}, {10, -90}})));
  protected
    // pulls an input that nothing is wired to down, without which the model has no solution
    parameter Modelica.Units.SI.Resistance Rin = 1e5;
  equation
    in1.i = (in1.v - GND.v)/Rin;
    in2.i = (in2.v - GND.v)/Rin;
    out1.v - GND.v = supply*noEvent(max(0.0, min(1.0, (in1.v - GND.v)/logic)));
    out2.v - GND.v = supply*noEvent(max(0.0, min(1.0, (in2.v - GND.v)/logic)));
    in1.i + in2.i + out1.i + out2.i + GND.i = 0;
    annotation(Icon(graphics = {Rectangle(extent = {{-100, 100}, {100, -100}}),
      Text(extent = {{-90, 50}, {-30, 30}}, textString = "in1"), Text(extent = {{-90, -30}, {-30, -50}}, textString = "in2"),
      Text(extent = {{30, 50}, {90, 30}}, textString = "out1"), Text(extent = {{30, -30}, {90, -50}}, textString = "out2"),
      Text(extent = {{-100, 140}, {100, 105}}, textString = "%name")}));
  end Driver;

  model Encoder "Encoder on a shaft; its two pins are set here, not wired"
    parameter String a = "D2" "Pin of channel A";
    parameter String b = "D3" "Pin of channel B";
    Modelica.Mechanics.Rotational.Interfaces.Flange_a flange
      annotation(Placement(transformation(extent = {{-110, -10}, {-90, 10}})));
    Modelica.Units.SI.AngularVelocity speed "Of the shaft";
  equation
    flange.tau = 0;
    speed = der(flange.phi);
    annotation(Icon(graphics = {Ellipse(extent = {{-80, 80}, {80, -80}}),
      Line(points = {{-90, 0}, {-80, 0}}), Text(extent = {{-70, 20}, {70, -20}}, textString = "%a %b"),
      Text(extent = {{-100, 135}, {100, 100}}, textString = "%name")}));
  end Encoder;

  model Servo "Hobby servo: its horn goes to the angle its pin gives; the pin is set here, not wired"
    parameter String pin = "D9";
    parameter Modelica.Units.SI.AngularVelocity fastest = 10.5 "0.1 s for 60 degrees";
    Modelica.Mechanics.Rotational.Interfaces.Flange_b flange "The horn"
      annotation(Placement(transformation(extent = {{90, -10}, {110, 10}})));
    Real angle(unit = "deg") = -1 "Asked for, 0 to 180; -1: stay";
  protected
    parameter Real wn(unit = "1/s") = 40 "How fast the horn follows";
    Modelica.Units.SI.Angle asked(start = Modelica.Constants.pi/2, fixed = true) "Moves no faster than the servo";
    Modelica.Units.SI.Angle phi(start = Modelica.Constants.pi/2, fixed = true);
    Modelica.Units.SI.AngularVelocity w(start = 0, fixed = true);
  equation
    der(asked) = noEvent(if angle < -0.5 then 0.0 else
      max(-fastest, min(fastest, (max(0.0, min(180.0, angle))*Modelica.Constants.pi/180 - asked)/0.02)));
    // the horn goes where the servo says, whatever hangs on it
    der(phi) = w;
    der(w) = wn^2*(asked - phi) - 2*wn*w;
    flange.phi = phi;
    annotation(Icon(graphics = {Rectangle(extent = {{-100, 60}, {60, -60}}), Ellipse(extent = {{40, 20}, {80, -20}}),
      Line(points = {{80, 0}, {90, 0}}), Text(extent = {{-95, 20}, {35, -20}}, textString = "%pin"),
      Text(extent = {{-100, 135}, {100, 100}}, textString = "%name")}));
  end Servo;

  model DistanceSensor "Distance sensor: where a sliding part is; its two pins are set here, not wired"
    parameter String trigger = "D7";
    parameter String echo = "D8";
    Modelica.Mechanics.Translational.Interfaces.Flange_a flange
      annotation(Placement(transformation(extent = {{-110, -10}, {-90, 10}})));
    Modelica.Units.SI.Position distance;
  equation
    flange.f = 0;
    distance = flange.s;
    annotation(Icon(graphics = {Rectangle(extent = {{-90, 60}, {100, -60}}), Ellipse(extent = {{-70, 40}, {0, -30}}),
      Ellipse(extent = {{20, 40}, {90, -30}}), Text(extent = {{-85, -35}, {95, -58}}, textString = "%trigger %echo"),
      Text(extent = {{-100, 135}, {100, 100}}, textString = "%name")}));
  end DistanceSensor;
end Parts;
