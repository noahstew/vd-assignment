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
