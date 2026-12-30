// Articula's page: React Flow's styles, the kit's over them, then the app's own (styles.css), then the app.
import "@xyflow/react/dist/style.css";
import "@paperboatlab/ui/tokens.css";
import "@paperboatlab/ui/ui.css";
import "@paperboatlab/ui/window.css";
import "./styles.css";
import { keepPage } from "@paperboatlab/ui/files";
import { createRoot } from "react-dom/client";
import { App } from "./App.tsx";

document.documentElement.dataset.app = "articula";
keepPage(); // a file dropped where nothing takes it must not leave the page
createRoot(document.getElementById("root")!).render(<App />);
// trial: a change to the page alone
