import { createRoot, hydrateRoot } from "react-dom/client";
import App from "./App";
import { installPublicDataFetchFallback } from "./lib/apiTransport";
import "./index.css";

installPublicDataFetchFallback();
const root = document.getElementById("root")!;
if (root.hasAttribute("data-ssr-home")) {
  // Resolve the two streamed Suspense boundaries before auth can update them.
  // The HTML remains visible while these modules download on a cold visit.
  Promise.all([import("./pages/Landing"), import("./components/ui/toaster")])
    .then(() => hydrateRoot(root, <App />))
    .catch(error => console.error("Homepage interactivity could not start", error));
} else {
  const openDashboard = root.querySelector<HTMLButtonElement>("button[data-open-dashboard]");
  const mountDashboard = () => createRoot(root).render(<App />);
  if (openDashboard) {
    // The Worker has already observed a data-service failure. The published
    // document works offline; request the interactive queries only on demand.
    openDashboard.hidden = false;
    openDashboard.addEventListener("click", () => {
      openDashboard.remove();
      mountDashboard();
    }, { once: true });
  } else {
    mountDashboard();
  }
}
