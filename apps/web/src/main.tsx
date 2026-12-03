import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { MutationCache, QueryCache, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import App from "./App";
import { TRPCProvider, createTrpcClient } from "./lib/trpc";
import "./index.css";

/**
 * When the session ends (idle timeout, signed out elsewhere, password reset), re-check who is signed in;
 * RequireAuth then sends the person to the sign-in page.
 */
function onApiError(error: unknown) {
  const e = error as { data?: { code?: string } | null };
  if (e.data?.code === "UNAUTHORIZED") {
    void queryClient.invalidateQueries({ queryKey: [["auth", "me"]] });
  }
}

const queryClient: QueryClient = new QueryClient({
  queryCache: new QueryCache({ onError: onApiError }),
  mutationCache: new MutationCache({ onError: onApiError }),
});
const trpcClient = createTrpcClient();

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <TRPCProvider trpcClient={trpcClient} queryClient={queryClient}>
        <App />
      </TRPCProvider>
    </QueryClientProvider>
  </StrictMode>,
);
