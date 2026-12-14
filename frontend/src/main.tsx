import { createRoot } from "react-dom/client";
import { BrowserRouter } from "react-router";
import { registerSW } from "virtual:pwa-register";
import { AuthProvider } from "./app/hooks/useAuth";
import App from "./app/App.tsx";
import { ErrorBoundary } from "./app/components/ErrorBoundary";
import { installErrorReporting } from "./app/utils/report";
import { installStaleVersionReload } from "./app/utils/staleVersion";
import "./styles/index.css";

registerSW({ immediate: true });
installStaleVersionReload();
installErrorReporting();

createRoot(document.getElementById("root")!).render(
  <BrowserRouter>
    <AuthProvider>
      <ErrorBoundary>
        <App />
      </ErrorBoundary>
    </AuthProvider>
  </BrowserRouter>
);
