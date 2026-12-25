model MessagesDemo
  "Intentionally broken, to show error and info cards.
   Open this file, then choose Model > Check (or press Ctrl+Shift+C).
   The Console's messages tab shows the cards; the console tab shows omc's log."

  annotation(uses(Modelica(version = "4.0.0")));

  // The duplicate `start` is one defect omc reports twice: an Error on the first value and
  // a Notification ("From here") on the second. That is the one error and one info card.
  Real x(start = 1, start = 2);

equation
  x = 1;
end MessagesDemo;
