import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { RouterProvider } from "react-router";
import { createRouter } from "./router";
import "./styles/globals.css";
import { applyTheme, readTheme } from "./lib/theme";
import { installPreloadErrorRecovery } from "./lib/chunkReload";

installPreloadErrorRecovery();

applyTheme(readTheme());

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <RouterProvider router={createRouter()} />
  </StrictMode>,
);
