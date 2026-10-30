import { Construction } from "lucide-react";

export default function PlaceholderPage({ title }: { title: string }) {
  return (
    <div>
      <h1 className="text-3xl font-bold tracking-tight text-heading">{title}</h1>
      <div className="mt-8 flex flex-col items-center rounded-xl border border-dashed border-line bg-white px-6 py-16 text-center">
        <Construction className="size-8 text-ink-muted" aria-hidden />
        <p className="mt-3 font-medium text-ink">{title} is coming soon</p>
        <p className="mt-1 text-sm text-ink-muted">This module hasn't been built yet.</p>
      </div>
    </div>
  );
}
