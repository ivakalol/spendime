# Frontend and PWA architecture

Spendime's browser client is React 19 + TypeScript, built by Vite and styled
with Tailwind CSS. Express serves the generated `dist/client` application in
production, so the API and PWA remain same-origin and cookie authentication
works in Safari, installed iOS mode, and desktop browsers without exposing a
token to JavaScript.

## Interface preference

Signed-in users start in **Experimental**. Settings → Interface switches
immediately between Experimental and New on the current device. The client stores
an explicit selection under `spendime.interface.v2.<userId>` in local storage.
The earlier `spendime.interface.<userId>` key is ignored, so everyone sees
Experimental once and later choices are kept. If storage is blocked, the choice
lasts for the current session and Settings shows a warning.

Both modes use the same routes, query cache, authenticated API and ledger. The
shared shell lives in `src/client/newInterface`. Experimental adds
`ExperimentalHome.tsx`, `components/EntryIcon.tsx` and `experimental.css`.
Activity can filter uncategorized entries alongside search, dates and account.
The row action and multi-select both use the same category assignment endpoint.

Experimental Activity requests `dayTotals=true` and groups rows by day. Each row
shows the amount that moved, with the personal share below it, so rows add up to
the day. New keeps a flat list and shows the personal share as the main amount.
Home charts use hours for one day, days up to 89 days and months beyond that.

## Local development

Start the API and Vite dev server in two terminals:

```bash
npm run dev:server
npm run dev:client
```

Open `http://localhost:5173`. Vite proxies `/api` and `/health` to port 3000.
For a production-equivalent build use `npm run build` then `npm start`, or use
`docker compose up -d --build` and open port 3000.

## Structure and state

- `src/client/api` owns request handling, exact backend types, query keys, and
  mutations. Every request includes cookie credentials and translates the
  backend error envelope consistently.
- TanStack Query is the only store for server financial data. Mutations
  invalidate affected lists, details, balances, transactions, and dashboard
  aggregates. React state is limited to open sheets, form values, filters, and
  navigation.
- `src/client/pages` is route-lazy-loaded. The authenticated shell provides a
  desktop navigation and iPhone-safe bottom navigation with a central Quick Add.
- A global 401 event removes financial cache entries, clears the current user,
  and returns the browser to login. Logout calls the revocation endpoint and
  clears the query cache. No session token is accessible to or persisted by the
  client.

## Money and charts

All `NUMERIC` money values remain decimal strings in types, queries, forms, and
API payloads. `utils/money.ts` rounds and groups decimal digits without
`Number`, `parseFloat`, or binary floating-point arithmetic. Examples:

```json
{ "amount": "29.9900", "currentValue": "2340.0000" }
```

Recharts requires JavaScript numbers. The only intentionally lossy conversion
is `utils/chartAdapter.ts`; its values are used only to place marks on a chart,
never to calculate labels, totals, returns, or API writes. Exact backend strings
drive all visible monetary labels and textual context.

## Financial and timezone semantics

The dashboard consumes `/api/dashboard` without recomputing totals. Actual
spending/income/net cash flow are presented separately from utility-adjusted
cost. Transfers are labeled as account-to-account movement. Asset principal,
market value, absolute gain, and simple return are distinct. A contribution can
optionally create an asset-purchase cash transaction, and that choice is shown
before submission.

Dates are formatted with the authenticated user's stored IANA timezone.
`datetime-local` values are interpreted in that timezone before an ISO instant
is sent to the API. Transaction date filters convert the inclusive displayed
end date to the backend's exclusive boundary. The browser timezone is only an
informational suggestion; it never overwrites the profile. PostgreSQL remains
authoritative for conversion of reporting boundaries to UTC and DST behavior.

In Settings → Money & dates, **Custom month start** aligns the Month view with a
chosen day (1–31). For example, day 5 shows October 5 through November 4. Days
29–31 clamp to the last day of shorter months without drifting subsequent cycles.
The switch and chosen day are stored on the user's profile across sessions and
devices. The default remains off, preserving the existing rolling 30-day Month
view. Day, Week, Year and Total remain unchanged. Full budget cycles compare with
the previous full cycle; the API also supports budget month-to-date comparisons.

## PWA, iOS, offline, and updates

`vite-plugin-pwa` generates the manifest and Workbox service worker. The
manifest uses standalone display, supplied 192/512/maskable icons, theme and
background colors, and a root start URL. `index.html` supplies `viewport-fit`,
Apple standalone/status-bar metadata, and a 180px Apple touch icon. Layouts use
all four CSS safe-area insets so sheets and bottom navigation clear notches,
Dynamic Island regions, and the home indicator.

Workbox precaches fingerprinted static assets, but deliberately excludes
`index.html` and the manifest. Navigations use `NetworkFirst`: while online the
latest HTML shell wins, while the last successful shell is used only when the
network fails. `navigateFallback` must stay `null`. The plugin default expects a
precached `index.html` and stops the routes from registering. Navigation preload
stays off because it repeats `/api` navigations, and a bank callback works once. Every `/api/*` GET uses `NetworkOnly`; authenticated financial
responses are never written to the service-worker cache. Mutations are not
queued: while offline the UI displays a banner, disables submission, and
returns a clear error.

The worker uses `skipWaiting`, `clientsClaim`, and automatic updates. At startup
the client registers with `updateViaCache: 'none'` and requests one update
check. An updated worker activates immediately and an already-controlled page
reloads at most once, so Safari and installed iOS PWAs transition to the newest
shell without an update button. The activation migration removes only legacy
Spendime Workbox precaches; it does not access cookies, Web Storage, IndexedDB,
or authentication state.

## Responsive and accessibility behavior

The minimum supported width is 320px. Cards stack at phone sizes, filters move
to two/three-column desktop layouts, charts are responsive, and transaction
rows avoid horizontal scrolling. Controls have at least 44px touch height.
Dialogs trap focus, close with Escape, restore focus, lock background scroll,
and expose dialog semantics. Financial status combines words/icons/symbols with
color, focus rings are visible, reduced-motion preferences are honored, and
loading/error/empty states are explicit.

## Tests and production checks

```bash
npm run test:client
npm test
npm run typecheck
npm run build
docker compose config
docker compose build
```

The frontend tests cover login, registration, protected routing, logout,
session expiration, Quick Add modes/validation/loading, cache invalidation,
exact decimal formatting, transfer/gain semantics, empty states, and PWA cache
policy/assets. Existing PostgreSQL-backed auth and financial tests remain part
of `npm test`.

## Current limitations

- Recurring rules are templates only; there is no scheduler or offline write
  synchronization.
- Simple asset return is not IRR, XIRR, TWR, or MWR.
- There is no FX conversion, so the dashboard displays currency-grouped server
  results and defaults summary emphasis to the user's base currency.
- iOS splash screens use the manifest/background and Apple touch icon; there is
  no brittle device-specific startup-image matrix.
