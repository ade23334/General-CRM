// Amounts are displayed in the institution's currency; ZMW until settings provide it.
const currency = new Intl.NumberFormat("en-ZM", { style: "currency", currency: "ZMW", maximumFractionDigits: 0 });
const shortDate = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric" });

export const formatMoney = (value: number) => currency.format(value);
export const formatNumber = (value: number) => value.toLocaleString("en-ZM");
export const formatDate = (iso: string) => shortDate.format(new Date(iso));

export const initials = (name: string) =>
  name
    .split(" ")
    .map((p) => p[0])
    .join("")
    .slice(0, 2)
    .toUpperCase();

export function shortName(name: string) {
  const [first, last] = name.split(" ");
  return last ? `${first} ${last[0]}.` : name;
}
