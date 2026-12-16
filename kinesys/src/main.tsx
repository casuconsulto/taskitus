import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import "./theme.css";

// Local QueryClient with the same conservative defaults the space SDK
// used: no retries on permanent client errors, bounded backoff otherwise,
// no refetch storms. The app invalidates the ["strategies"] and
// ["playbooks"] keys after every mutation, same as before.
const PERMANENT = new Set([400, 401, 403, 404, 409, 413, 415, 422]);
const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 0,
      refetchOnWindowFocus: false,
      retry: (failureCount, error) => {
        const status = (error as Error & { status?: number })?.status;
        if (status !== undefined && PERMANENT.has(status)) return false;
        return failureCount < 3;
      },
    },
  },
});

const rootEl = document.querySelector<HTMLElement>("[data-generated-space-root]");
if (!rootEl) {
  throw new Error("missing generated space root element");
}

createRoot(rootEl).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <div className="hatch-space-root" data-hatch-space-root>
        <App />
      </div>
    </QueryClientProvider>
  </StrictMode>,
);

// preview badge: visible only on vercel preview deployments,
// never on the canonical domain.
if (/\.vercel\.app$/.test(location.hostname)) {
  const pill = document.createElement("div");
  pill.textContent = "preview — under development";
  pill.style.cssText =
    "position:fixed;right:.6rem;bottom:.6rem;z-index:9999;" +
    "background:#111;color:#7CFC00;border:1px dashed #7CFC00;" +
    "border-radius:999px;font-family:ui-monospace,monospace;" +
    "font-size:.72rem;padding:.25rem .6rem;pointer-events:none";
  document.body.appendChild(pill);
}
