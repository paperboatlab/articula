// The drawing tools and Save: in the right panel, and on the canvas while that panel is closed.

import { Key } from "@paperboatlab/ui";
import { type Tool, useIconEditor } from "./editor.tsx";

const TOOLS: { tool: Tool; label: string; hint: string }[] = [
  { tool: "select", label: "select", hint: "Click a shape, drag to move, drag a corner to resize" },
  { tool: "line", label: "line", hint: "Drag a line" },
  { tool: "rect", label: "rect", hint: "Drag a rectangle" },
  { tool: "ellipse", label: "ellipse", hint: "Drag an ellipse" },
  { tool: "poly", label: "polygon", hint: "Drag a triangle, then edit it in the text" },
  { tool: "arc", label: "arc", hint: "Drag an arc" },
  { tool: "text", label: "text", hint: "Click to add text" },
  { tool: "pin", label: "pin", hint: "Click an edge to place the selected connector" },
];

/** The tool buttons are icons, not words: the canvas is the subject. */
function ToolIcon({ tool }: { tool: Tool }) {
  const common = {
    viewBox: "0 0 16 16",
    "aria-hidden": true,
    fill: "none",
    stroke: "currentColor",
    strokeWidth: 1.35,
    strokeLinecap: "round",
    strokeLinejoin: "round",
  } as const;
  switch (tool) {
    case "select":
      return (
        <svg {...common}>
          <path d="M3.5 2.5 8 13l1.4-4.2L13.5 7z" />
        </svg>
      );
    case "line":
      return (
        <svg {...common}>
          <path d="M3 13 13 3" />
        </svg>
      );
    case "rect":
      return (
        <svg {...common}>
          <rect x="2.5" y="3.5" width="11" height="9" rx="1" />
        </svg>
      );
    case "ellipse":
      return (
        <svg {...common}>
          <ellipse cx="8" cy="8" rx="5.5" ry="4.5" />
        </svg>
      );
    case "poly":
      return (
        <svg {...common}>
          <path d="M8 2.5 14 13.5H2z" />
        </svg>
      );
    case "arc":
      return (
        <svg {...common}>
          <path d="M2.5 11a5.5 5.5 0 0 1 11 0" />
          <path d="M2.5 13h11" opacity=".45" />
        </svg>
      );
    case "text":
      return (
        <svg {...common}>
          <path d="M3 3h10M8 3v10M5.5 13h5" />
        </svg>
      );
    case "pin":
      return (
        <svg {...common}>
          <circle cx="5" cy="5" r="2.2" />
          <path d="m6.6 6.6 6 6M10.5 9.5l-1 2.5 2.5-1" />
        </svg>
      );
  }
}

export function DrawingTools() {
  const { tool, setTool, ports, readOnly } = useIconEditor();
  return TOOLS.map((t) => (
    <Key
      key={t.tool}
      size="sm"
      kind="quiet"
      className="icon-tool"
      title={readOnly && t.tool !== "select" ? readOnly : `${t.label} — ${t.hint}`}
      aria-label={t.label}
      aria-pressed={tool === t.tool}
      disabled={(t.tool === "pin" && ports.length === 0) || (!!readOnly && t.tool !== "select")}
      onClick={() => setTool(t.tool)}
    >
      <ToolIcon tool={t.tool} />
    </Key>
  ));
}

export function SaveKey() {
  const { dirty, saved, save, readOnly } = useIconEditor();
  return (
    <Key size="sm" kind="primary" disabled={!dirty || !!readOnly} title={readOnly} onClick={() => void save()}>
      {saved ? "Saved" : "Save"}
    </Key>
  );
}
