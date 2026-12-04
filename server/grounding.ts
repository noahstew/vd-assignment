// Checks that every dollar figure in a reply came from a tool, not from the model or the customer's message.
// The eval runner has its own, stricter parser on purpose: the system under test doesn't grade itself.

const DOLLAR_AMOUNT = /\$\s?(\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d+))?\s?([kK]\b)?/g;

/** Dollar amounts written with a "$" as positive numbers: "$9,800" -> 9800, "$12.5k" -> 12500, "-$7,200" -> 7200. */
export function dollarAmounts(text: string): number[] {
  return [...text.matchAll(DOLLAR_AMOUNT)].map((match) => {
    const value = Number(`${(match[1] ?? "").replaceAll(",", "")}.${match[2] ?? "0"}`);
    return Math.round((match[3] ? value * 1000 : value) * 100) / 100;
  });
}

/** Every number anywhere in a value, as absolute values (equity can be negative; replies quote it as "$7,200"). */
export function numbersIn(value: unknown, into = new Set<number>()): Set<number> {
  if (typeof value === "number") into.add(Math.abs(value));
  else if (Array.isArray(value)) value.forEach((item) => numbersIn(item, into));
  else if (value !== null && typeof value === "object") Object.values(value).forEach((item) => numbersIn(item, into));
  return into;
}

/** Amounts in the reply that are not in the grounded set. $0 is always allowed ("nothing owing"). */
export function ungroundedAmounts(reply: string, grounded: ReadonlySet<number>): number[] {
  return [...new Set(dollarAmounts(reply))].filter((amount) => amount !== 0 && !grounded.has(amount));
}
