within PaperboatHardware;
package Parts "What a board's pins are wired to, and the pin itself"
  model Pin "One pin of a board"
    parameter Modelica.Units.SI.Voltage volts = 5 "Of the board";
    parameter Modelica.Units.SI.Current amps = 0.02 "That a pin can give";
    parameter Boolean analog = false "A station reads it as analogRead does, not as digitalRead";
    Modelica.Electrical.Analog.Interfaces.PositivePin p;
    Modelica.Electrical.Analog.Interfaces.NegativePin n "The board's ground";
    // no current limit and no readings here: each makes a step of a station several times as dear
    Real drive = -1 "0 to 1: that share of volts (PWM by its mean); below 0: open, but -2: input with its pull-up";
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
    g = noEvent(if drive >= 0 then 1.0 elseif drive > -1.5 then R/Ropen else R/Rpull);
    E = volts*noEvent(if drive >= 0 then min(1.0, drive) elseif drive > -1.5 then 0.0 else 1.0);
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
    annotation(Icon(graphics = {
      Line(points = {{-50, 80}, {10, 80}}, color = {0, 0, 255}),
      Line(points = {{0, 80}, {0, 95}}, color = {0, 0, 255}),
      Line(points = {{-50, -80}, {10, -80}}, color = {0, 0, 255}),
      Line(points = {{0, -80}, {0, -95}}, color = {0, 0, 255}),
      Line(points = {{-50, 80}, {-50, 66}}, color = {0, 0, 255}),
      Line(points = {{-50, 30}, {-80, 62}}, color = {0, 0, 255}),
      Line(points = {{-50, 30}, {-50, -30}}, color = {0, 0, 255}),
      Line(points = {{-50, -66}, {-80, -34}}, color = {0, 0, 255}),
      Line(points = {{-50, -66}, {-50, -80}}, color = {0, 0, 255}),
      Line(points = {{10, 80}, {10, 66}}, color = {0, 0, 255}),
      Line(points = {{10, 30}, {-20, 62}}, color = {0, 0, 255}),
      Line(points = {{10, 30}, {10, -30}}, color = {0, 0, 255}),
      Line(points = {{10, -66}, {-20, -34}}, color = {0, 0, 255}),
      Line(points = {{10, -66}, {10, -80}}, color = {0, 0, 255}),
      Line(points = {{-50, 14}, {52, 14}, {52, 40}, {92, 40}}, color = {0, 0, 255}),
      Line(points = {{10, -14}, {52, -14}, {52, -40}, {92, -40}}, color = {0, 0, 255}),
      Ellipse(extent = {{-57, 7}, {-43, 21}}, lineColor = {0, 0, 255}, fillColor = {0, 0, 255}, fillPattern = FillPattern.Solid),
      Ellipse(extent = {{3, -21}, {17, -7}}, lineColor = {0, 0, 255}, fillColor = {0, 0, 255}, fillPattern = FillPattern.Solid),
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
    annotation(Icon(graphics = {
      Line(points = {{-92, 0}, {-66, 0}}, color = {64, 64, 64}),
      Ellipse(extent = {{-66, -74}, {82, 74}}, lineColor = {64, 64, 64}, fillColor = {215, 215, 215}, fillPattern = FillPattern.Solid),
      Polygon(points = {{54, -5}, {72, -6}, {72, 6}, {54, 5}}, lineColor = {64, 64, 64}, fillColor = {64, 64, 64}, fillPattern = FillPattern.Solid),
      Polygon(points = {{50, 19}, {66, 27}, {60, 37}, {45, 27}}, lineColor = {64, 64, 64}, fillColor = {64, 64, 64}, fillPattern = FillPattern.Solid),
      Polygon(points = {{35, 37}, {45, 52}, {35, 58}, {27, 42}}, lineColor = {64, 64, 64}, fillColor = {64, 64, 64}, fillPattern = FillPattern.Solid),
      Polygon(points = {{13, 46}, {14, 64}, {2, 64}, {3, 46}}, lineColor = {64, 64, 64}, fillColor = {64, 64, 64}, fillPattern = FillPattern.Solid),
      Polygon(points = {{-11, 42}, {-19, 58}, {-29, 52}, {-19, 37}}, lineColor = {64, 64, 64}, fillColor = {64, 64, 64}, fillPattern = FillPattern.Solid),
      Polygon(points = {{-29, 27}, {-44, 37}, {-50, 27}, {-34, 19}}, lineColor = {64, 64, 64}, fillColor = {64, 64, 64}, fillPattern = FillPattern.Solid),
      Polygon(points = {{-38, 5}, {-56, 6}, {-56, -6}, {-38, -5}}, lineColor = {64, 64, 64}, fillColor = {64, 64, 64}, fillPattern = FillPattern.Solid),
      Polygon(points = {{-34, -19}, {-50, -27}, {-44, -37}, {-29, -27}}, lineColor = {64, 64, 64}, fillColor = {64, 64, 64}, fillPattern = FillPattern.Solid),
      Polygon(points = {{-19, -37}, {-29, -52}, {-19, -58}, {-11, -42}}, lineColor = {64, 64, 64}, fillColor = {64, 64, 64}, fillPattern = FillPattern.Solid),
      Polygon(points = {{3, -46}, {2, -64}, {14, -64}, {13, -46}}, lineColor = {64, 64, 64}, fillColor = {64, 64, 64}, fillPattern = FillPattern.Solid),
      Polygon(points = {{27, -42}, {35, -58}, {45, -52}, {35, -37}}, lineColor = {64, 64, 64}, fillColor = {64, 64, 64}, fillPattern = FillPattern.Solid),
      Polygon(points = {{45, -27}, {60, -37}, {66, -27}, {50, -19}}, lineColor = {64, 64, 64}, fillColor = {64, 64, 64}, fillPattern = FillPattern.Solid),
      Ellipse(extent = {{-5, -13}, {21, 13}}, lineColor = {64, 64, 64}, fillColor = {192, 192, 192}, fillPattern = FillPattern.Solid),
      Text(extent = {{-150, -120}, {150, -80}}, textString = "%a, %b"),
      Text(extent = {{-100, 140}, {100, 105}}, textString = "%name")}));
  end Encoder;

  model Servo "Hobby servo: its horn goes to the angle its pin gives; the pin is set here, not wired"
    parameter String pin = "D9";
    parameter Modelica.Units.SI.AngularVelocity fastest = 10.5 "0.1 s for 60 degrees";
    Modelica.Mechanics.Rotational.Interfaces.Flange_b flange "The horn"
      annotation(Placement(transformation(extent = {{90, -10}, {110, 10}})));
    Real angle(unit = "deg") = -1 "Asked for, 0 to 180; below 0: stay";
  protected
    parameter Real wn(unit = "1/s") = 40 "How fast the horn follows";
    Modelica.Units.SI.Angle asked(start = Modelica.Constants.pi/2, fixed = true) "Moves no faster than the servo";
    Modelica.Units.SI.Angle phi(start = Modelica.Constants.pi/2, fixed = true);
    Modelica.Units.SI.AngularVelocity w(start = 0, fixed = true);
  equation
    der(asked) = noEvent(if angle < 0 then 0.0 else
      max(-fastest, min(fastest, (min(180.0, angle)*Modelica.Constants.pi/180 - asked)/0.02)));
    // the horn goes where the servo says, whatever hangs on it
    der(phi) = w;
    der(w) = wn^2*(asked - phi) - 2*wn*w;
    flange.phi = phi;
    annotation(Icon(graphics = {
      Rectangle(extent = {{-94, 14}, {-80, 30}}, lineColor = {64, 64, 64}, fillColor = {192, 192, 192}, fillPattern = FillPattern.Solid),
      Rectangle(extent = {{-80, -40}, {30, 40}}, lineColor = {64, 64, 64}, fillColor = {192, 192, 192}, fillPattern = FillPattern.Solid),
      Ellipse(extent = {{17, -25}, {67, 25}}, lineColor = {64, 64, 64}, fillColor = {215, 215, 215}, fillPattern = FillPattern.Solid),
      Polygon(points = {{31, 4}, {58, 76}, {68, 84}, {78, 78}, {78, 68}, {54, -4}}, lineColor = {64, 64, 64}, fillColor = {255, 255, 255}, fillPattern = FillPattern.Solid),
      Ellipse(extent = {{33, -9}, {51, 9}}, lineColor = {64, 64, 64}, fillColor = {64, 64, 64}, fillPattern = FillPattern.Solid),
      Line(points = {{67, 0}, {92, 0}}, color = {64, 64, 64}),
      Text(extent = {{-150, -120}, {150, -80}}, textString = "%pin"),
      Text(extent = {{-100, 140}, {100, 105}}, textString = "%name")}));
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
    annotation(Icon(graphics = {
      Line(points = {{-92, 0}, {-72, 0}}, color = {0, 127, 0}),
      Rectangle(extent = {{-72, -46}, {92, 46}}, lineColor = {0, 127, 0}, fillColor = {215, 215, 215}, fillPattern = FillPattern.Solid),
      Ellipse(extent = {{-64, -34}, {4, 34}}, lineColor = {64, 64, 64}, fillColor = {255, 255, 255}, fillPattern = FillPattern.Solid),
      Ellipse(extent = {{-46, -16}, {-14, 16}}, lineColor = {64, 64, 64}, fillColor = {192, 192, 192}, fillPattern = FillPattern.Solid),
      Ellipse(extent = {{16, -34}, {84, 34}}, lineColor = {64, 64, 64}, fillColor = {255, 255, 255}, fillPattern = FillPattern.Solid),
      Ellipse(extent = {{34, -16}, {66, 16}}, lineColor = {64, 64, 64}, fillColor = {192, 192, 192}, fillPattern = FillPattern.Solid),
      Text(extent = {{-150, -120}, {150, -80}}, textString = "%trigger, %echo"),
      Text(extent = {{-100, 140}, {100, 105}}, textString = "%name")}));
  end DistanceSensor;
end Parts;
