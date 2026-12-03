import { createTRPCClient, httpBatchLink } from "@trpc/client";
import { createTRPCContext } from "@trpc/tanstack-react-query";
import superjson from "superjson";
import type { AppRouter } from "@mfcrm/api/router";
import { ACTIVITY_HEADER, recentlyActive } from "./activity";

export const { TRPCProvider, useTRPC } = createTRPCContext<AppRouter>();

export function createTrpcClient() {
  return createTRPCClient<AppRouter>({
    links: [
      httpBatchLink({
        url: "/api/trpc",
        transformer: superjson,
        fetch: (input, init) => fetch(input, { ...init, credentials: "include" }),
        // Only requests the person caused keep the session alive; background refreshes don't.
        headers: ({ opList }) => (opList.some((op) => op.type === "mutation") || recentlyActive() ? { [ACTIVITY_HEADER]: "1" } : {}),
      }),
    ],
  });
}
