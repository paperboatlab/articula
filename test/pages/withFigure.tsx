// Simulate with a place for the figure of its open run beside it, as the window has (shell/Workbench.tsx).
import { type ComponentProps, useState } from "react";
import { Simulate } from "../../src/simulate/Simulate.tsx";

const PANEL = { hidden: false, overlay: false, onFold: () => {}, onHidden: () => {}, roomWidth: undefined };

export function WithFigure(props: Omit<ComponentProps<typeof Simulate>, "figure">) {
  const [slot, setSlot] = useState<HTMLElement | null>(null);
  const [shown, setShown] = useState(false);
  return (
    <main className="ws" style={{ height: "100vh" }}>
      <div className="mid" />
      <div className="figure-slot" ref={setSlot} data-own-keys />
      <section className="panel side simside" style={{ width: 380 }}>
        <div className="panel-body">
          <Simulate {...props} figure={{ slot, panel: PANEL, width: shown ? 420 : 0, onShown: setShown }} />
        </div>
      </section>
    </main>
  );
}
