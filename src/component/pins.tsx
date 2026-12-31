// A board's wired pins on its card: what the board does with each, which a station's port for it goes by (rig.cpp).
import { type IconName, Select } from "@paperboatlab/ui";
import type { ComponentInst, Connection } from "../model/types.ts";

/** What each kind is called, and its drawing. */
const KINDS: Record<string, { label: string; icon: IconName }> = {
  analog_in: { label: "Analog input", icon: "pin-analog-in" },
  digital_out: { label: "Digital output", icon: "pin-digital-out" },
  digital_in: { label: "Digital input", icon: "pin-digital-in" },
  pullup_in: { label: "Digital input with pull-up", icon: "pin-pull-up" },
  pwm_out: { label: "PWM output", icon: "pin-pwm-out" },
};

/** What a pin that can do `can` does where the model doesn't say, as the board's part has it (rig.cpp). */
const unsaid = (can: string[]) => ["analog_in", "pwm_out"].find((kind) => can.includes(kind)) ?? "digital_in";

/** What the pin `pin` of the board `part` does: as the model says, else as the board has it. Undefined for no pin. */
export function kindOf(part: ComponentInst, pin: string) {
  const set = part.params[`pin${pin}.kind`];
  const can = part.kinds?.[pin];
  return can && (set ? set.slice(set.lastIndexOf(".") + 1) : unsaid(can));
}

/** Whether the setting `name` of `part` is what one of its board's pins does: the pin's row has it, no parameter's. */
export const isPinKind = (part: ComponentInst, name: string) =>
  !!part.kinds && /^pin.+\.kind$/.test(name) && name.slice(3, -5) in part.kinds;

/** A row for each pin of the board `part` that a wire reaches. `onKind`: the pin's new setting, "" for none. */
export function PinsInUse({
  part,
  wires,
  readOnly,
  onKind,
}: {
  part: ComponentInst;
  wires: Connection[];
  readOnly: boolean;
  onKind: (name: string, value: string) => void;
}) {
  const wired = new Set(wires.flatMap((w) => [w.a, w.b]));
  // in the board's order, each with what it can do
  const pins = part.ports.flatMap(({ id }) => {
    const can = part.kinds?.[id];
    return can && wired.has(`${part.name}.${id}`) ? [{ pin: id, can }] : [];
  });
  if (!pins.length) return null;
  return (
    <div className="studio-popover-section">
      <span className="studio-popover-label">Pins in use</span>
      {pins.map(({ pin, can }) => {
        return (
          <div key={pin} className="studio-port-row">
            <span className="studio-port-name">{pin}</span>
            <Select
              label={`What pin ${pin} is`}
              size="sm"
              readOnly={readOnly}
              value={kindOf(part, pin)!}
              options={can.map((kind) => ({ value: kind, ...(KINDS[kind] ?? { label: kind }) }))}
              // what it does anyway is not written down: changed and changed back, the model's text is as it was
              onChange={(kind) =>
                onKind(`pin${pin}.kind`, kind === unsaid(can) ? "" : `PaperboatHardware.Kind.${kind}`)
              }
            />
          </div>
        );
      })}
    </div>
  );
}
