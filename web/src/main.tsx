import { DecisionDialog } from "./shared/Decision";
import { report } from "./api/diagnostics";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import "./index.css";
import App from "./App";
import { cleanFragmentStores } from "./media/fragmentStore";
void cleanFragmentStores().catch(() => {});
const client = new QueryClient({
  defaultOptions: { queries: { retry: false } },
});
window.addEventListener("error", () => report("SCRIPT"));
window.addEventListener("unhandledrejection", () => report("PROMISE"));
createRoot(document.getElementById("root")!, {
  onCaughtError: () => report("RENDER"),
  onUncaughtError: () => report("RENDER"),
}).render(
  <QueryClientProvider client={client}>
    <App />
    <DecisionDialog />
  </QueryClientProvider>,
);
