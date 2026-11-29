import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import { upgradeLegacyLink } from "./nav";
import "./styles.css";
import "./aui.css";
import "./shell.css";

if ("serviceWorker" in navigator && navigator.serviceWorker.controller) {
  navigator.serviceWorker.addEventListener(
    "controllerchange",
    () => window.location.reload(),
    { once: true },
  );
}

upgradeLegacyLink();

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
