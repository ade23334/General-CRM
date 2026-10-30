import { useQuery } from "@tanstack/react-query";
import { useTRPC } from "./lib/trpc";

export default function App() {
  const trpc = useTRPC();
  const health = useQuery(trpc.system.health.queryOptions());

  return (
    <main className="min-h-screen bg-slate-50 p-8">
      <h1 className="text-2xl font-semibold text-slate-900">Microfinance CRM</h1>
      <p className="mt-2 text-sm text-slate-600">
        API: {health.isPending ? "checking…" : health.isError ? "unreachable" : health.data.status}
      </p>
    </main>
  );
}
