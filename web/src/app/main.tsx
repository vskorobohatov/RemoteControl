import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter } from "react-router";
import { clearDataCache } from "@shared/api/cache";
import { registerServiceWorker } from "@shared/lib/serviceWorker";
import { App } from "./App";
import { RemoteControlProvider } from "./providers/RemoteControlContext";
import "./styles/global.scss";

const container = document.getElementById("root");
if (container === null) {
  throw new Error("missing #root element");
}

clearDataCache();
registerServiceWorker();

createRoot(container).render(
  <StrictMode>
    <BrowserRouter>
      <RemoteControlProvider>
        <App />
      </RemoteControlProvider>
    </BrowserRouter>
  </StrictMode>,
);
