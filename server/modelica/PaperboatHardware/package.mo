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
    parameter Modelica.Units.SI.Frequency hz = 0
      "A share between 0 and 1 switches it on this many times a second (0: it gives that share of volts all the time)";
    Modelica.Electrical.Analog.Interfaces.PositivePin p;
    Modelica.Electrical.Analog.Interfaces.NegativePin n "The board's ground";
    // no current limit and no readings here: each makes a step of a station several times as dear
    Real drive = -1 "0 to 1: on for that share of the time; below 0: open, but -2: input with its pull-up";
  protected
    parameter Modelica.Units.SI.Resistance R = 0.1*volts/amps "Inside a driven pin";
    parameter Modelica.Units.SI.Resistance Ropen = 1e7 "From an open pin to ground";
    parameter Modelica.Units.SI.Resistance Rpull = 35000 "The pull-up";
    Modelica.Units.SI.Voltage v;
    Modelica.Units.SI.Current i "Out of the pin";
    // the pin is a source E behind a resistance inside; g is R over that resistance
    Real g;
    Modelica.Units.SI.Voltage E;
    Modelica.Units.SI.Time start(start = 0, fixed = hz > 0) "When the period that runs began";
    Real share "Of volts, what it gives now while drive is 0 or more";
  equation
    // each period begins on and goes off after drive of it, as analogWrite does; none runs at full on, off or open
    if hz > 0 then
      when time >= pre(start) + 1/hz and drive > 0 and drive < 1 then
        start = time;
      end when;
      share = if noEvent(drive >= 1) then 1.0 elseif noEvent(drive <= 0) then 0.0 elseif time - start < drive/hz then 1.0
        else 0.0;
    else
      start = 0;
      share = noEvent(min(1.0, drive));
    end if;
    v = p.v - n.v;
    i = -p.i;
    p.i + n.i = 0;
    g = noEvent(if drive >= 0 then 1.0 elseif drive > -1.5 then R/Ropen else R/Rpull);
    E = volts*(if noEvent(drive >= 0) then share elseif noEvent(drive > -1.5) then 0.0 else 1.0);
    g*(v - E) + R*i = 0;
  end Pin;
  annotation(uses(Modelica(version = "4.0.0")));
end PaperboatHardware;
