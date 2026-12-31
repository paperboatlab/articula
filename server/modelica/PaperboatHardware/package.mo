within ;
package PaperboatHardware "Boards, and what is wired to their pins"
  type Kind = enumeration(
      analog_in "Analog input",
      digital_in "Digital input",
      pullup_in "Digital input with pull-up",
      digital_out "Digital output",
      pwm_out "PWM output") "What a board does with a pin";
protected
  model Pin "One pin of a board"
    parameter Modelica.Units.SI.Voltage volts = 5 "Of the board";
    parameter Modelica.Units.SI.Current amps = 0.02 "That a pin can give";
    parameter Kind kind = Kind.digital_in "What the board does with it, which a station's port goes by";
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
  annotation(uses(Modelica(version = "4.0.0")));
end PaperboatHardware;
