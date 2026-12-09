// A compact side picker for a pin: four words in the kit's dropdown, not a wide switch row.
import { Select } from "@paperboatlab/ui";
import { type IconPort } from "@paperboatlab/ui/canvas";
import { SIDE_OPTIONS } from "../icon/look.ts";

/** `readOnly` (an example): why it can't change; the side shows, out of its well, and doesn't open. */
export function SideSelect({
  value,
  onChange,
  label,
  readOnly,
}: {
  value: IconPort["side"];
  onChange: (side: IconPort["side"]) => void;
  label: string;
  readOnly?: string;
}) {
  return (
    <Select
      label={label}
      size="sm"
      className="icon-side-select"
      readOnly={!!readOnly}
      title={readOnly}
      value={value}
      options={SIDE_OPTIONS}
      onChange={onChange}
    />
  );
}
