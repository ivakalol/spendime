# Spendime project structure

Spendime is a same-origin React/Express application. Vite builds the browser
client into `dist/client` and TypeScript builds server code into `dist/src`.
The app container serves both. The banking worker and one-off sync command
also use PostgreSQL. The browser accesses financial data through Express.

```text
spendime/
|-- database/init/             # ordered schema, role and migration scripts
|-- scripts/                   # deployment, banking diagnostics and Pi maintenance
|-- docs/                      # deployment, auth, API, and frontend contracts
|-- public/                    # source PWA icons and brand mark
|-- src/
|   |-- server.ts              # API entrypoint
|   |-- banking-worker.ts      # scheduled banking sync
|   |-- banking-sync-once.ts   # one-off banking sync
|   |-- shared/                # money, budget dates, currencies and shared rules
|   |-- server/                # auth, RLS DB layer, domain routes/repositories
|   `-- client/
|       |-- api/               # typed API client and TanStack Query hooks
|       |-- app/               # root routes and query client
|       |-- auth/              # session restoration and auth screens
|       |-- components/        # design-system, shell, PWA status
|       |-- features/          # Quick Add, assignments, repayments and grouping
|       |-- newInterface/      # default shell and scoped styles
|       |-- public/            # landing page, previews and tutorials
|       |-- pages/             # lazy-loaded product areas
|       `-- utils/             # money, chart boundary, timezone helpers
|-- tests/
|   |-- client/                # jsdom UI/query/PWA tests
|   |-- auth.integration.test.ts
|   `-- finance.integration.test.ts
|-- Dockerfile
|-- docker-compose.yml
|-- vite.config.ts
|-- tailwind.config.ts
|-- tsconfig.json              # server
`-- tsconfig.client.json       # browser
```

## Key boundaries

- The backend and PostgreSQL are authoritative for balances, amortization,
  returns, analytics, ownership, and timezone buckets.
- The browser retains exact money as decimal strings. Only chart coordinates
  cross the documented lossy visualization adapter.
- HttpOnly session cookies are never exposed to React or stored in browser
  storage. A 401 invalidates authenticated client state.
- TanStack Query owns all remote data. Local React state is transient UI state.
- Protected financial requests use an authenticated route layer whose
  transaction-local `app.current_user_id` activates PostgreSQL RLS. The PWA
  cannot supply or override an owner ID.
