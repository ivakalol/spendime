# Working on Spendime

At the start of each session read [current state](docs/CURRENT_STATE.md)
and [product context](docs/PROJECT_CONTEXT.md). Check the working tree and
recent commits for changes since the snapshot. Preserve unrelated edits.
Use [the README](README.md) to find implementation guides.
Read only the topic guides needed for the task. Old audits describe specific releases.

## Working from a short request

- For implementation requests, infer routine details from existing patterns,
  implement the smallest complete change, verify it and summarize briefly.
  Ask only when the answer materially changes the outcome or permission is needed.
  Keep requests for advice or audits read-only unless edits are requested.
- When available, use Graphify for cross-file impact, callers and related tests
  in `ivakalol/spendime`. Compare its commit with local HEAD and check uncommitted
  changes. Verify against local code and continue locally if indexing is incomplete.
- Choose relevant Addy Osmani skills selectively, such as `frontend-ui-engineering`
  for screen design or `debugging-and-error-recovery` for unexpected behavior.
  Keep routine edits lightweight. Use Ponytail's `ponytail-review` for complex
  changes that may be overbuilt. Avoid duplicate simplification reviews.
- Treat plugin availability as optional. Preserve financial correctness,
  access controls and regression tests when simplifying.

## Follow a change across layers

- For ledger changes, trace the route and repository under `src/server/domains`,
  the SQL in `database/init`, reporting views, and affected UI queries.
  Preserve decimal strings, currency boundaries, profile dates and historical entries.
  Test a concrete balance and its effect on reports, including reversal where applicable.
- Derive the user from the session. Preserve transaction-local RLS context,
  origin checks and server-side banking gates. Test cross-user denial.
  Keep credentials, cookies and real financial records out of fixtures and docs.
- For UI work, follow [design guidance](docs/DESIGN_SYSTEM.md). Check shared
  changes in both shells and check English and Bulgarian copy.
- For schema changes, add a numbered migration, review preflight checks and
  document existing-volume upgrades in [deployment](docs/deployment.md).
  Preserve Linux ARM64 support. Keep real bank sync and production operations
  separate from local verification.

## Verify and hand off

- Run focused Vitest tests, then `npm run typecheck` and `npm run build` for
  relevant code changes. Use `npm run test:client` for the browser suite.
- Use a disposable initialized PostgreSQL database for `npm test` and integration
  tests. Set `TEST_DATABASE_URL` to its restricted app role in the test process.
  An empty value falls back to `DATABASE_URL`. The deployment subset is narrower.
- For documentation alone, check links, commands and claims against the source.
  Update affected guides with behavior changes, decisions with durable rationale,
  and current state whenever a feature, limitation, priority, audience or
  hosting model changes. Keep the feature map accurate, replace obsolete facts
  and skip chat history. Update the roadmap when priorities change. Only mark
  a release deployed when verified. Leave dated test results tied to their revision.
- Report what changed, checks run, failures and remaining uncertainty.
