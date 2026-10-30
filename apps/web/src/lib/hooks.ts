import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useTRPC } from "./trpc";

/** Current signed-in user (always present inside RequireAuth). */
export function useMe() {
  const trpc = useTRPC();
  return useQuery(trpc.auth.me.queryOptions()).data ?? null;
}

/** Whether the signed-in user holds a permission. UI hint only; the API enforces it. */
export function useCan() {
  const me = useMe();
  return (permission: string) => !!me?.permissions.includes(permission);
}

export function useDebounced<T>(value: T, delay = 300) {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setDebounced(value), delay);
    return () => clearTimeout(t);
  }, [value, delay]);
  return debounced;
}
