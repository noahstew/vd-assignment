# Build log

One entry per completed feature, newest at the bottom.

## F1: Project setup, data generator, search_inventory
- Status: Done
- Completed: 2026-12-03 20:05
- Commits: 5caf859..e2709fa (9 commits) plus this build log commit, tag F1-done
- Built: Root package (one package.json, D1) with Express server (/api/health only) and Vite + React client shell; `npm run dev` runs both with /api proxied. Seeded generator (D2) producing 200 trade-ins and 50 inventory cars. `search_inventory` in server/tools/searchInventory.ts with zod-validated filters, price sort, limit and totalMatches (D4); server/storage.ts loads and validates inventory.json. Vitest launcher for Windows drive-letter bug (D3).
- Tests: 32/32 unit tests passing (24 search_inventory, 8 data); `npm run typecheck` (root + client) clean; `npx tsc --noEmit` clean
- Evals: None. The eval runner is built in F2, so no run exists yet.
- Review: Own review of `git diff 71a3c0a..HEAD`: no `any`, no secrets, only intentional console output (server start line, generator CLI); zod 4.6 APIs (strict, toLowerCase, pipe) verified in node_modules; `npm run build && npm start` checked. Reviewer subagent: no significant findings; one minor finding fixed (trade-ins dated before their model year, f50403d). Other notes accepted: MX-5/BRZ/Supra are labelled "sedan" because the bodyType enum has no coupe; storage resolves data/ from the cwd, so the server must start from the repo root.
- Decisions: D1, D2, D3, D4
- Known issues: Body types for sports cars are approximate (no coupe in the enum). Data is synthetic and not market data.
- Handoff: Next is F2 (eval cases + runner, stub agent until F3). Done-when checks for F1: dev start verified by curl through the Vite proxy; generate verified byte-identical and guarded by tests/data.test.ts. Useful data facts for eval cases: 12 Honda Civic trade-ins from 2016-2020 (a 2018 Civic, 92,000 km, good has plenty of comparables); rare models are Mazda MX-5 (1), Volkswagen Golf R (1), Subaru BRZ (2), Toyota Supra (2) and Toyota Sienna (0 trade-ins, but 3 in inventory); 7 SUVs at $25k-$40k; inventory prices span $12,495-$49,495; stock numbers are STK-1001..STK-1050. Run tests with `npm test`, not bare `npx vitest` (D3). `npm run eval` and `npm run workflow` are stubs in package.json to replace. search_inventory takes `(args: unknown, inventory?)` and returns `{ cars, totalMatches }` or `{ error, details }`; its JSON schema for the model is not written yet (do it in F3 in server/tools/index.ts). It rejects null field values, which some models send for unused optional args; watch for this in F3. If you change data/generate.ts, rerun `npm run generate` and commit the JSON, or tests/data.test.ts fails.
