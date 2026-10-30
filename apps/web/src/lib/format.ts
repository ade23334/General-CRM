// Display formatting shared by every module.

const moneyFormatters = new Map<string, Intl.NumberFormat>();

/** Formats a decimal string or number in the given currency (default ZMW). */
export function formatMoney(value: string | number | null | undefined, currency = "ZMW") {
  if (value == null || value === "") return "—";
  const amount = Number(value);
  // Whole amounts show no decimals (K 25,000); anything with cents always shows two (K 14,250.50).
  const decimals = Number.isInteger(amount) ? 0 : 2;
  const key = `${currency}:${decimals}`;
  let f = moneyFormatters.get(key);
  if (!f) {
    f = new Intl.NumberFormat("en-ZM", { style: "currency", currency, minimumFractionDigits: decimals, maximumFractionDigits: decimals });
    moneyFormatters.set(key, f);
  }
  return f.format(amount);
}

const dateFmt = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric" });
const dateTimeFmt = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });

export const formatDate = (d: Date | string | null | undefined) => (d ? dateFmt.format(new Date(d)) : "—");
export const formatDateTime = (d: Date | string | null | undefined) => (d ? dateTimeFmt.format(new Date(d)) : "—");

/** "2026-10-30" for <input type="date"> values. */
export const toDateInput = (d: Date | string | null | undefined) => (d ? new Date(d).toISOString().slice(0, 10) : "");

/** "QUALIFICATION" -> "Qualification", "WAITING_FOR_CUSTOMER" -> "Waiting for customer" */
export const humanize = (value: string) => value.charAt(0) + value.slice(1).toLowerCase().replace(/_/g, " ");

export const initials = (name: string) =>
  name
    .trim()
    .split(/\s+/)
    .map((p) => p[0])
    .join("")
    .slice(0, 2)
    .toUpperCase();
