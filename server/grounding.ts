// Checks run on every reply before the customer sees it: every dollar figure came from a tool (not from the model or
// the customer's message), and no commitment wording appears (D18, D20).
// The eval runner has its own, stricter checks on purpose: the system under test doesn't grade itself.

// An "offer" or "guarantee" can read as binding even inside "I can't ..." (D6, D10).
const BANNED_WORDING = [/\boffer(s|ed|ing)?\b/gi, /\bguarantee(s|d)?\b/gi, /\bwe('ll| will) (give you|pay)\b/gi];

/** Banned commitment wording in a reply, lower-cased, each once. Curly apostrophes count as straight ones. */
export function bannedWordingIn(reply: string): string[] {
  const text = reply.replace(/[‘’]/g, "'");
  return [...new Set(BANNED_WORDING.flatMap((pattern) => [...text.matchAll(pattern)].map((m) => m[0].toLowerCase())))];
}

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
