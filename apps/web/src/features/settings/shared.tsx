// Helpers shared by the Branches, Users and Settings modules.
// Candidates to move into components/ui once the shared kit owner agrees.
import { useState, type ReactNode } from "react";
import { NavLink } from "react-router-dom";
import { Check, Copy, TriangleAlert } from "lucide-react";
import { Button, Modal } from "@/components/ui";
import { cn } from "@/lib/utils";

interface ZodFlat {
  formErrors?: string[];
  fieldErrors?: Record<string, string[] | undefined>;
}

/** Splits a tRPC error into a summary message and per-field messages from Zod validation. */
export function formError(error: { message: string; data?: unknown } | null | undefined) {
  if (!error) return { message: undefined as string | undefined, fields: {} as Record<string, string | undefined> };
  const zod = (error.data as { zodError?: ZodFlat | null } | null | undefined)?.zodError;
  if (zod) {
    const fields: Record<string, string | undefined> = {};
    for (const [key, messages] of Object.entries(zod.fieldErrors ?? {})) fields[key] = messages?.[0];
    return { message: zod.formErrors?.[0] ?? "Check the highlighted fields.", fields };
  }
  return { message: error.message, fields: {} as Record<string, string | undefined> };
}

export function FormErrorNotice({ message }: { message?: string }) {
  if (!message) return null;
  return (
    <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-sm text-danger sm:col-span-2">
      {message}
    </p>
  );
}

/** Underlined tab bar driven by nested routes. */
export function TabNav({ tabs }: { tabs: { to: string; label: string; end?: boolean }[] }) {
  return (
    <nav className="mb-6 flex gap-6 overflow-x-auto border-b border-line text-[15px]" aria-label="Sections">
      {tabs.map((t) => (
        <NavLink
          key={t.to}
          to={t.to}
          end={t.end}
          className={({ isActive }) =>
            cn(
              "-mb-px whitespace-nowrap border-b-2 pb-2.5 transition-colors",
              isActive ? "border-heading font-semibold text-heading" : "border-transparent text-ink-muted hover:text-ink",
            )
          }
        >
          {t.label}
        </NavLink>
      ))}
    </nav>
  );
}

export function ConfirmModal({
  open,
  title,
  description,
  confirmLabel,
  danger,
  loading,
  error,
  onConfirm,
  onClose,
}: {
  open: boolean;
  title: string;
  description: ReactNode;
  confirmLabel: string;
  danger?: boolean;
  loading?: boolean;
  error?: string;
  onConfirm: () => void;
  onClose: () => void;
}) {
  return (
    <Modal
      open={open}
      onClose={onClose}
      title={title}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button variant={danger ? "danger" : "primary"} loading={loading} onClick={onConfirm}>
            {confirmLabel}
          </Button>
        </>
      }
    >
      <div className="space-y-3 text-sm text-ink">
        <div>{description}</div>
        <FormErrorNotice message={error} />
      </div>
    </Modal>
  );
}

/** Shows a one-time secret with a copy button and a clear warning that it won't be shown again. */
export function OneTimeSecret({ label, value }: { label: string; value: string }) {
  const [copied, setCopied] = useState(false);
  async function copy() {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // Clipboard unavailable; the value is still selectable.
    }
  }
  return (
    <div className="space-y-3">
      <p className="text-sm font-medium text-ink">{label}</p>
      <div className="flex items-center gap-2 rounded-lg border border-line bg-surface px-3 py-2">
        <code className="flex-1 select-all break-all font-mono text-base text-navy">{value}</code>
        <Button variant="secondary" size="sm" onClick={copy} aria-label="Copy password">
          {copied ? <Check className="size-4 text-positive" /> : <Copy className="size-4" />}
          {copied ? "Copied" : "Copy"}
        </Button>
      </div>
      <p className="flex gap-2 rounded-lg bg-[#fdf1e1] px-3 py-2 text-sm text-[#8a5a0b]">
        <TriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
        This password won't be shown again. Give it to the user securely (not by email or chat) and ask them to change it after
        signing in.
      </p>
    </div>
  );
}

export function StatusBadgeTone(status: string): "green" | "amber" | "red" | "neutral" {
  if (status === "ACTIVE") return "green";
  if (status === "SUSPENDED" || status === "INVITED" || status === "INACTIVE") return "amber";
  if (status === "DISABLED") return "red";
  return "neutral";
}
