// Articula's page: React Flow's styles, the kit's over them, then the app's own (styles.css), then the app.
import "@xyflow/react/dist/style.css";
import "@paperboatlab/ui/tokens.css";
import "@paperboatlab/ui/ui.css";
import "@paperboatlab/ui/window.css";
import "./styles.css";
import { createRoot } from "react-dom/client";
import { App } from "./App.tsx";

document.documentElement.dataset.app = "articula";
createRoot(document.getElementById("root")!).render(<App />);
