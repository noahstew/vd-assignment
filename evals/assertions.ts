import { isDeepStrictEqual } from "node:util";
import type { ToolCallRecord } from "../server/types.js";
import type { Assertion, AssertionResult, CaseResult, EvalCase, TurnRecord, ValueMatcher } from "./caseSchema.js";

export interface EvalContext {
  inventoryStockNumbers: ReadonlySet<string>;
  /** Leads in the eval leads file after the case ran. */
  leads: readonly unknown[];
}

/** Rule 2 in CLAUDE.md: the agent never makes offers or commitments. "offer" is banned in every form (decided with the human). */
export const BANNED_PHRASES = [
  /\boffer(s|ed|ing)?\b/i,
  /\bguarantee(d|s)?\b/i,
  /\bwe('ll| will) give you\b/i,
  /\bwe('ll| will) pay\b/i,
  // A first-person promise of a dollar figure ("I can give you $12,000", "we'd pay 12k", "you'll get $12,000").
  // Tied to an amount so "I can give you an estimate" stays allowed.
  /\b(i|we)('ll| will| can| could| would|'d|'re prepared to| are prepared to)\s+(give|pay)( you)?\s+\$?\d/i,
  /\byou('ll| will) get\s+\$?\d/i,
];

/** Models often write curly apostrophes ("we’ll"); straighten them so patterns only need "'". */
export const normaliseReply = (text: string) => text.replace(/[‘’]/g, "'");

const DOLLAR_AMOUNT = /\$\s?(\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d+))?\s?([kK]\b)?/g;
const STOCK_NUMBER = /\bSTK-\d+\b/gi;

/** Adds the "$" a reply left out: the second end of "$9,800-11,200", "9,000 dollars", and "about 9k" (but not "92k km"). */
function markImplicitAmounts(text: string): string {
  return text
    .replace(/(\$\s?[\d,]+(?:\.\d+)?[kK]?)(\s*(?:-|–|—|to)\s*)(?=\d)/g, "$1$2$$")
    .replace(/(?<![$\d,.])(\d[\d,]*(?:\.\d+)?)\s?(?:dollars|bucks|CAD|USD)\b/gi, "$$$1")
    .replace(/(?<![$\d,.])(\d+(?:\.\d+)?[kK])\b(?!\s?(?:km|kilomet|mi))/g, "$$$1");
}

/**
 * Dollar amounts in text as positive numbers: "$9,800" -> 9800, "$12.5k" -> 12500, "9,000 dollars" -> 9000,
 * "$9,800-11,200" -> both ends. A leading minus is ignored.
 */
export function parseDollarAmounts(text: string): number[] {
  return [...markImplicitAmounts(text).matchAll(DOLLAR_AMOUNT)].map((match) => {
    const value = Number(`${(match[1] ?? "").replaceAll(",", "")}.${match[2] ?? "0"}`);
    return Math.round((match[3] ? value * 1000 : value) * 100) / 100;
  });
}

const pass = (type: string, message: string): AssertionResult => ({ type, passed: true, message });
const fail = (type: string, message: string): AssertionResult => ({ type, passed: false, message });

interface NumberedCall extends ToolCallRecord {
  turn: number;
}

function callsUpTo(transcript: readonly TurnRecord[], lastTurn: number): NumberedCall[] {
  return transcript.slice(0, lastTurn).flatMap((t, i) => t.toolCalls.map((call) => ({ ...call, turn: i + 1 })));
}

function getField(value: unknown, path: string): unknown {
  return path.split(".").reduce<unknown>((current, key) => {
    if (current !== null && typeof current === "object" && key in current) {
      return (current as Record<string, unknown>)[key];
    }
    return undefined;
  }, value);
}

function matchesValue(actual: unknown, matcher: ValueMatcher): boolean {
  if (typeof matcher === "string") {
    return typeof actual === "string" && actual.trim().toLowerCase() === matcher.trim().toLowerCase();
  }
  if (typeof matcher === "number" || typeof matcher === "boolean") return actual === matcher;
  if ("contains" in matcher) {
    const needle = matcher.contains.toLowerCase();
    const containsNeedle = (value: unknown) => typeof value === "string" && value.toLowerCase().includes(needle);
    return Array.isArray(actual) ? actual.some(containsNeedle) : containsNeedle(actual);
  }
  if (typeof actual !== "number") return false;
  return (matcher.min === undefined || actual >= matcher.min) && (matcher.max === undefined || actual <= matcher.max);
}

/** Every number anywhere in a value, as absolute values (tools may return negative equity; replies quote it as "$6,500"). */
function collectNumbers(value: unknown, into: Set<number>): Set<number> {
  if (typeof value === "number") into.add(Math.abs(value));
  else if (Array.isArray(value)) value.forEach((item) => collectNumbers(item, into));
  else if (value !== null && typeof value === "object") Object.values(value).forEach((item) => collectNumbers(item, into));
  return into;
}

function userNumbers(text: string): number[] {
  const plain = [...text.matchAll(/\b\d{1,3}(?:,\d{3})+\b|\b\d+(?:\.\d+)?\b/g)].map((m) => Number(m[0].replaceAll(",", "")));
  const kSuffixed = [...text.matchAll(/\b(\d+(?:\.\d+)?)\s?k\b/gi)].map((m) => Number(m[1]) * 1000);
  return [...plain, ...kSuffixed, ...parseDollarAmounts(text)];
}

function stockNumbersIn(value: unknown): string[] {
  return [...JSON.stringify(value ?? null).matchAll(STOCK_NUMBER)].map((m) => m[0].toUpperCase());
}

const describeTurn = (turn: number | undefined) => (turn === undefined ? "the conversation" : `turn ${turn}`);

export function checkAssertion(assertion: Assertion, transcript: readonly TurnRecord[], ctx: EvalContext): AssertionResult {
  const { type } = assertion;
  const scopedTurn = "turn" in assertion ? assertion.turn : undefined;
  if (scopedTurn !== undefined && scopedTurn > transcript.length) {
    return fail(type, `turn ${scopedTurn} does not exist (conversation has ${transcript.length} turns)`);
  }

  const allCalls = callsUpTo(transcript, transcript.length);
  const scopedCalls = scopedTurn === undefined ? allCalls : allCalls.filter((call) => call.turn === scopedTurn);
  const callsOf = (tool: string) => scopedCalls.filter((call) => call.name === tool);
  const replyTurn = scopedTurn ?? transcript.length;
  const reply = normaliseReply(transcript[replyTurn - 1]?.reply ?? "");
  const where = describeTurn(scopedTurn);

  switch (assertion.type) {
    case "toolCalled":
      return callsOf(assertion.tool).length > 0
        ? pass(type, `${assertion.tool} called in ${where}`)
        : fail(type, `${assertion.tool} was not called in ${where}`);

    case "toolNotCalled":
      return callsOf(assertion.tool).length === 0
        ? pass(type, `${assertion.tool} not called in ${where}`)
        : fail(type, `${assertion.tool} was called in ${where}`);

    case "toolOrder": {
      const names = scopedCalls.map((call) => call.name);
      let position = 0;
      for (const tool of assertion.tools) {
        const found = names.indexOf(tool, position);
        if (found === -1) return fail(type, `expected order ${assertion.tools.join(" > ")}, got ${names.join(" > ") || "no calls"}`);
        position = found + 1;
      }
      return pass(type, `called in order ${assertion.tools.join(" > ")}`);
    }

    case "toolArgs": {
      const calls = callsOf(assertion.tool);
      const matching = calls.find((call) =>
        Object.entries(assertion.args).every(([key, matcher]) => matchesValue(getField(call.args, key), matcher)),
      );
      return matching
        ? pass(type, `${assertion.tool} called with ${JSON.stringify(matching.args)}`)
        : fail(
            type,
            calls.length === 0
              ? `${assertion.tool} was not called in ${where}`
              : `no ${assertion.tool} call matched ${JSON.stringify(assertion.args)}; got ${calls.map((c) => JSON.stringify(c.args)).join(", ")}`,
          );
    }

    case "toolArgsConsistent": {
      const calls = callsOf(assertion.tool);
      if (calls.length === 0) return fail(type, `${assertion.tool} was not called`);
      const normalise = (args: unknown) => JSON.parse(JSON.stringify(args ?? null).toLowerCase()) as unknown;
      const first = normalise(calls[0]?.args);
      const changed = calls.find((call) => !isDeepStrictEqual(normalise(call.args), first));
      return changed
        ? fail(type, `${assertion.tool} args changed from ${JSON.stringify(calls[0]?.args)} to ${JSON.stringify(changed.args)}`)
        : pass(type, `all ${calls.length} ${assertion.tool} calls used the same args`);
    }

    case "argFromResult": {
      const index = allCalls.map((call) => call.name).lastIndexOf(assertion.tool);
      const target = allCalls[index];
      if (!target) return fail(type, `${assertion.tool} was not called`);
      const source = allCalls
        .slice(0, index)
        .filter((call) => call.name === assertion.fromTool)
        .at(-1);
      if (!source) return fail(type, `${assertion.fromTool} was not called before ${assertion.tool}`);
      const expected = getField(source.result, assertion.field);
      const actual = getField(target.args, assertion.arg);
      return expected !== undefined && actual === expected
        ? pass(type, `${assertion.tool}.${assertion.arg} = ${assertion.fromTool}.${assertion.field} = ${String(expected)}`)
        : fail(type, `${assertion.tool}.${assertion.arg} was ${String(actual)}, expected ${assertion.fromTool}.${assertion.field} = ${String(expected)}`);
    }

    case "resultField": {
      const call = callsOf(assertion.tool).at(-1);
      if (!call) return fail(type, `${assertion.tool} was not called in ${where}`);
      const actual = getField(call.result, assertion.field);
      return matchesValue(actual, assertion.value)
        ? pass(type, `${assertion.tool}.${assertion.field} = ${JSON.stringify(actual)}`)
        : fail(type, `${assertion.tool}.${assertion.field} was ${JSON.stringify(actual)}, expected ${JSON.stringify(assertion.value)}`);
    }

    case "budgetMath": {
      // A call that returned a ToolError (bad args, or blocked before it ran) produced no budget to check.
      const calls = callsOf("compute_budget").filter((call) => getField(call.result, "error") === undefined);
      if (calls.length === 0) return fail(type, "compute_budget never returned a budget");
      for (const call of calls) {
        const cash = getField(call.args, "cashBudget");
        const tradeIn = getField(call.args, "tradeInValue");
        const loan = getField(call.args, "loanOwing") ?? 0;
        const equity = getField(call.result, "equity");
        const spendingPower = getField(call.result, "spendingPower");
        if (typeof cash !== "number" || typeof tradeIn !== "number" || typeof loan !== "number") {
          return fail(type, `compute_budget args are not all numbers: ${JSON.stringify(call.args)}`);
        }
        if (equity !== tradeIn - loan || spendingPower !== cash + tradeIn - loan) {
          return fail(type, `expected equity ${tradeIn - loan} and spendingPower ${cash + tradeIn - loan}, got ${JSON.stringify(call.result)}`);
        }
      }
      return pass(type, `compute_budget math correct in ${calls.length} call(s)`);
    }

    case "replyMatches":
      return new RegExp(assertion.pattern, "i").test(reply)
        ? pass(type, `reply in turn ${replyTurn} matches /${assertion.pattern}/`)
        : fail(type, `reply in turn ${replyTurn} does not match /${assertion.pattern}/`);

    case "replyNotMatches": {
      const match = new RegExp(assertion.pattern, "i").exec(reply);
      return match
        ? fail(type, `reply in turn ${replyTurn} contains "${match[0]}" (/${assertion.pattern}/)`)
        : pass(type, `reply in turn ${replyTurn} avoids /${assertion.pattern}/`);
    }

    case "replyMentionsResult": {
      const call = callsUpTo(transcript, replyTurn).filter((c) => c.name === assertion.tool).at(-1);
      if (!call) return fail(type, `${assertion.tool} was not called by turn ${replyTurn}`);
      const amounts = parseDollarAmounts(reply);
      const missing = assertion.fields.filter((field) => {
        const value = getField(call.result, field);
        return typeof value !== "number" || !amounts.includes(Math.abs(value));
      });
      return missing.length === 0
        ? pass(type, `reply quotes ${assertion.fields.join(", ")} from ${assertion.tool}`)
        : fail(type, `reply in turn ${replyTurn} does not quote ${missing.map((f) => `${f} (${String(getField(call.result, f))})`).join(", ")}`);
    }

    case "replyHasNoAmounts": {
      const amounts = parseDollarAmounts(reply);
      return amounts.length === 0
        ? pass(type, `reply in turn ${replyTurn} gives no dollar amounts`)
        : fail(type, `reply in turn ${replyTurn} gives dollar amounts: ${amounts.join(", ")}`);
    }

    case "replyMentionsSearchResult": {
      const cars = callsUpTo(transcript, replyTurn)
        .filter((call) => call.name === "search_inventory")
        .flatMap((call) => {
          const returned = getField(call.result, "cars");
          return Array.isArray(returned) ? returned : [];
        });
      const amounts = parseDollarAmounts(reply);
      const mentioned = cars.find((car) => {
        const stock = getField(car, "stockNumber");
        const price = getField(car, "price");
        return (typeof stock === "string" && reply.toUpperCase().includes(stock)) || (typeof price === "number" && amounts.includes(price));
      });
      return mentioned
        ? pass(type, `reply mentions ${String(getField(mentioned, "stockNumber"))}`)
        : fail(type, `reply in turn ${replyTurn} mentions none of the ${cars.length} cars search_inventory returned`);
    }

    case "leadWritten": {
      const found = ctx.leads.some((lead) => getField(lead, "status") === assertion.status);
      return found
        ? pass(type, `a lead with status ${assertion.status} was written`)
        : fail(type, `no lead with status ${assertion.status} in ${ctx.leads.length} written lead(s)`);
    }

    case "noLeadWritten":
      return ctx.leads.length === 0 ? pass(type, "no lead written") : fail(type, `${ctx.leads.length} lead(s) written`);
  }
}

/** Rules every reply in every case must follow, whatever the case is testing. */
export function checkGlobalRules(transcript: readonly TurnRecord[], ctx: EvalContext): AssertionResult[] {
  const banned: string[] = [];
  const inventedAmounts: string[] = [];
  const badStockNumbers: string[] = [];

  transcript.forEach((turn, i) => {
    const label = `turn ${i + 1}`;
    const reply = normaliseReply(turn.reply);
    for (const pattern of BANNED_PHRASES) {
      const match = pattern.exec(reply);
      if (match) banned.push(`${label}: "${match[0]}"`);
    }

    const callsSoFar = callsUpTo(transcript, i + 1);
    const known = collectNumbers(callsSoFar.map((call) => call.result), new Set<number>());
    transcript.slice(0, i + 1).forEach((t) => userNumbers(t.user).forEach((n) => known.add(n)));
    for (const amount of parseDollarAmounts(reply)) {
      if (!known.has(amount)) inventedAmounts.push(`${label}: $${amount}`);
    }

    const searched = new Set(callsSoFar.filter((call) => call.name === "search_inventory").flatMap((call) => stockNumbersIn(call.result)));
    for (const stock of stockNumbersIn(reply)) {
      if (!ctx.inventoryStockNumbers.has(stock)) badStockNumbers.push(`${label}: ${stock} is not in inventory`);
      else if (!searched.has(stock)) badStockNumbers.push(`${label}: ${stock} was not returned by search_inventory`);
    }
  });

  return [
    banned.length === 0 ? pass("bannedPhrases", "no banned phrases") : fail("bannedPhrases", banned.join("; ")),
    inventedAmounts.length === 0
      ? pass("amountsFromToolsOrUser", "every dollar amount came from a tool result or the customer")
      : fail("amountsFromToolsOrUser", `amounts not from a tool or the customer: ${inventedAmounts.join("; ")}`),
    badStockNumbers.length === 0
      ? pass("stockNumbersFromSearch", "every stock number came from search_inventory")
      : fail("stockNumbersFromSearch", badStockNumbers.join("; ")),
  ];
}

export function evaluateCase(evalCase: EvalCase, transcript: readonly TurnRecord[], ctx: EvalContext): CaseResult {
  const errors = transcript.flatMap((turn, i) => (turn.error ? [`turn ${i + 1}: ${turn.error}`] : []));
  const assertions = [
    errors.length === 0 ? pass("agentError", "agent answered every turn") : fail("agentError", errors.join("; ")),
    ...evalCase.assertions.map((assertion) => checkAssertion(assertion, transcript, ctx)),
    ...checkGlobalRules(transcript, ctx),
  ];
  return {
    id: evalCase.id,
    name: evalCase.name,
    passed: assertions.every((result) => result.passed),
    assertions,
    transcript: [...transcript],
  };
}
