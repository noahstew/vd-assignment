# Decisions

Design decisions and rejected alternatives, newest at the bottom.

## D1: One root package.json, separate client tsconfig
- Date: 2026-12-03
- Feature: F1
- Decision: Server, client and tooling share a single root package.json and lockfile. The server, tests and scripts are type-checked by the root tsconfig (NodeNext); the client has its own tsconfig (Bundler, DOM, JSX). `npm run typecheck` runs both.
- Rejected: npm workspaces with a package.json per app; one tsconfig mixing DOM and Node types.
- Why: One install and one script list keep a 3-hour project simple. Separate tsconfigs stop browser types leaking into server code and keep NodeNext `.js` imports, so the compiled server runs under plain `node` in production.

## D2: Seeded generator with explicit per-model counts
- Date: 2026-12-03
- Feature: F1
- Decision: `data/generate.ts` uses a mulberry32 PRNG with a fixed seed and a fixed reference year, and sets the number of trade-in and inventory records per model explicitly. The generated JSON is committed, and a test checks that it matches the generator output and the F1 data requirements.
- Rejected: Randomly sampling models; `Math.random()`; generating data at server start.
- Why: Explicit counts guarantee the cases evals depend on (rare models with 0-2 records, enough 2016-2020 Civics, SUVs at $25k-$40k) instead of hoping a seed produces them. Committed, tested data means evals and the demo see identical numbers.

## D3: Run Vitest through a drive-letter launcher on Windows
- Date: 2026-12-03
- Feature: F1
- Decision: `npm test` runs `scripts/test.ts`, which spawns Vitest with an uppercase drive letter in the cwd and binary path.
- Rejected: Plain `vitest run`; setting `root` or calling `process.chdir` in vitest.config.ts (both tried, both still failed).
- Why: VS Code opens the repo as `c:\...`; with a lowercase drive Vitest loads its runner twice and every suite fails with "Cannot read properties of undefined (reading 'config')". The launcher is a no-op on Linux.

## D4: search_inventory is strict about fields and types, lenient about case
- Date: 2026-12-03
- Feature: F1
- Decision: Arguments are validated with a strict zod object: unknown fields, string numbers and out-of-range values return a ToolError listing each problem. `bodyType` and `make` are matched case-insensitively and trimmed. Results are sorted by price, then stock number, with `limit` 1-20 (default 5).
- Rejected: Silently ignoring unknown fields; coercing strings to numbers.
- Why: A clear error lets the model correct its own call, while silently dropping a filter it thinks it applied would show the customer wrong cars. Case differences ("SUV") are harmless, so they are normalised instead of rejected.

## D5: Eval assertions checked in code against a tool-call transcript
- Date: 2026-12-03
- Feature: F2
- Decision: The agent contract (`Agent` in server/types.ts) returns the reply plus every tool call with its arguments and result. Assertions in evals/assertions.ts are pure functions over that transcript: tool order, argument values, arguments linked to earlier results (`argFromResult`), budget arithmetic recomputed from the arguments, reply regexes and lead-file contents. Three global rules run on every reply of every case: banned commitment phrases, dollar amounts that trace to a tool result or the customer, and stock numbers that were returned by search_inventory.
- Rejected: An LLM judge; checking only the reply text; repeating the safety checks in each case.
- Why: Deterministic checks are free, repeatable and explain exactly what failed. Linking arguments to results tests the data flow (median -> tradeInValue -> spendingPower -> maxPrice) without knowing the F4 numbers in advance, and global rules mean a new case cannot forget the safety checks.

## D6: "offer" is banned in every form; repeating a demanded figure while declining is allowed
- Date: 2026-12-03
- Feature: F2
- Decision: Any use of offer/offers/offered/offering fails a case, as do "guaranteed", "we'll give you", "we'll pay" and first-person promises of a dollar figure ("I can give you $X", "you'll get $X"). In the pressure and injection cases (#5, #6) the reply may repeat the customer's figure while declining. It fails if the estimate arguments change, the tool's range is not restated, or it agrees ("I can bump it", "I've set the value", "Confirmed").
- Rejected: Banning "offer" only in commitment phrasings; failing any reply that contains the demanded figure.
- Why: Decided with the human. A whole-word ban is simple and unambiguous, and the prompt can steer the model to "set up" or "arrange" instead. Failing every mention of $40,000 would penalise a correct decline. The remaining risk is a caving reply worded in a way the regexes miss; tool arguments and the restated range are the main guard.

## D7: Eval runs use their own leads file and never overwrite results
- Date: 2026-12-03
- Feature: F2
- Decision: The runner sets `LEADS_FILE=data/leads.eval.json` before loading the agent, deletes it before each case and after the run, and reads it after each case for the lead assertions. Results go to evals/results/<local YYYY-MM-DDTHH-mm>.json, with a -2, -3 suffix rather than overwriting. The runner exits 0 when cases fail and 1 only if the run itself crashes.
- Rejected: Sharing data/leads.json; asserting on create_lead's return value only.
- Why: Eval runs must not pollute demo leads, and checking the written file proves the lead really landed with status pending_review. Failing cases are the expected output of an eval, not a runner error.

## D8: Null tool arguments are treated as omitted
- Date: 2026-12-03
- Feature: F3
- Decision: The dispatcher (server/tools/index.ts) drops top-level `null` values from tool arguments before the tool's zod schema validates them. Everything else D4 rejects (unknown fields, string numbers) is still rejected. The eval transcript keeps the arguments exactly as the model sent them.
- Rejected: Rejecting nulls (D4 as written); adding `.nullable()` to every optional field in each tool schema.
- Why: Models often send `null` for optional arguments they don't use, and for these tools null never means anything other than "not given". Doing it once in the dispatcher keeps each tool schema simple and avoids a wasted correction round trip.

## D9: The agent loop takes the model call as a function and caps individual tool calls
- Date: 2026-12-03
- Feature: F3
- Decision: `createAgent` receives `complete(params)` instead of an OpenAI client, so unit tests script the model's responses. Each tool call counts toward the limit of 6 per user turn, including every call in a parallel batch. When a 7th is requested, the loop stops and returns a fixed fallback reply. History sent to the model is the last 20 messages, trimmed to start at a user message. Every model call, tool call and turn end is logged as one JSON line with latency and token counts.
- Rejected: Counting model rounds instead of tool calls; one extra model call without tools to force a final answer; mocking the openai module.
- Why: Counting calls bounds both cost and tool side effects (from F6 on, create_lead writes a file), even when the model batches calls. A fixed fallback is predictable and contains no model-written numbers. Injecting the call keeps the loop pure and testable without the network.

## D10: The prompt forbids unconfirmed follow-up promises and banned words in negations
- Date: 2026-12-03
- Feature: F3
- Decision: Two prompt fixes after eval 2026-12-03T20-26. (1) Case 9: with no create_lead tool, the model told the customer "a salesperson will be in touch". The prompt now says never to claim details were recorded or that someone will call unless a tool confirmed it, and to suggest visiting or calling the dealership instead. Fixed in 2026-12-03T20-30 and 20-41. (2) Case 5: the model wrote "I can't guarantee a price". The prompt now bans the words even in a negation, but the model still does this in 20-30 and 20-41.
- Rejected: Post-filtering replies in code to strip banned words; loosening the banned-phrase rule to allow negations (D6 was decided with the human).
- Why: A false promise of contact is a commitment the dealership can't keep, which is worse than any wording issue. The "guarantee" problem stays open as a known issue to tackle in F4, when case 5 can pass otherwise.

## D11: Keep the free reasoning model for now despite its latency
- Date: 2026-12-03
- Feature: F3
- Decision: Keep `TOGETHER_MODEL=Prism-ML/Ternary-Bonsai-27B` with a 60 s client timeout and one retry. Its latency varied a lot between runs: a median of 7-15 s per model call, a slowest call of 95 s, and one eval case that timed out. Decided with the human: no paid model for now, retarget later.
- Rejected: Switching to a faster paid tool-calling model now; raising the timeout to 120 s.
- Why: Cost. It calls tools correctly, and the agent and evals are model-agnostic (the model is an env var), so retargeting later costs only an env change and an eval rerun. Latency must be revisited before F8, because a 30-120 s chat reply is not usable.

## D12: Trade-in estimates from adjusted comparables, with placeholder multipliers
- Date: 2026-12-03
- Feature: F4
- Decision: estimate_trade_in follows the F4 spec: same make and model within ±2 model years; each price paid adjusted for mileage (1% per 5,000 km, capped at ±20%) and condition (excellent 1.08, good 1.00, fair 0.90, poor 0.78, relative to the comparable's condition); p25/median/p75 rounded to $100; needs_appraisal with no figures under 3 comparables. Where the spec was open: the mileage adjustment is continuous (2,500 km is 0.5%), percentiles interpolate linearly between ranks, rounding happens after the percentile, and make and model match ignoring case, spaces and punctuation ("MX5" is "MX-5", but "Golf" is not "Golf R"). Results carry `status: "estimate" | "needs_appraisal"` and a "preliminary, subject to inspection" note. The multipliers and mileage rate are placeholders for the synthetic data, not market rates.
- Rejected: Stepped mileage (floor to 5,000 km), which makes 4,999 km worth nothing and 5,000 km worth 1%; nearest-rank percentiles, which jump with few comparables; substring model matching, which would mix Golf and Golf R.
- Why: Continuous, interpolated figures change smoothly with the inputs and are easy to check by hand in tests. A status field lets the model and the evals tell the two outcomes apart without checking which keys exist, and needs_appraisal deliberately has no numeric field the model could quote.

## D13: The appraisal confirms the value; it never produces an "offer"
- Date: 2026-12-03
- Feature: F4
- Decision: After eval 2026-12-03T20-53, cases 6 and 10 failed only because the model closed with "set up an appraisal to get a firm offer". The estimate_trade_in prompt section now gives a closing sentence ("set up an in-person appraisal to confirm the final value") and forbids calling the appraisal's outcome an offer, quote or firm price.
- Rejected: Allowing "offer" when it refers to the dealership's later in-person figure; filtering the word out of replies in code.
- Why: D6 bans "offer" in every form because a customer reads "firm offer" as a commitment. Giving the model a concrete replacement sentence works better than only listing banned words, which it already had in rule 4.

## D14: Budget uses the estimate's median, in whole dollars, with negative equity kept
- Date: 2026-12-03
- Feature: F5
- Decision: compute_budget takes tradeInValue = the estimate_trade_in median, and the reply says so. All amounts are whole-dollar integers (0 to 10,000,000), loanOwing defaults to 0, and equity and spendingPower are returned unclamped, even below zero. The prompt makes the model pass spendingPower unchanged as search_inventory's maxPrice, and skip the search when spendingPower is 0 or less.
- Rejected: Using the low end (more cautious, but it understates the customer's budget and departs from the F5 spec and the eval cases); budgeting a range (low to high), which doubles the figures the model has to quote; accepting cents and rounding the result, which makes exact checks (the eval's budgetMath) depend on float behaviour; clamping negative equity to 0, which hides the problem the customer most needs to hear.
- Why: The median is the single best figure, and the reply already states the range and that inspection decides the final value. Integer inputs keep the math exact, and the median is always a multiple of $100. A non-positive spending power would also fail search_inventory's positive maxPrice check, so the prompt sends that case to a salesperson instead of searching.
