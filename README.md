# Spendime

Spendime is a self-hosted personal-finance application focused on true financial
utility: ordinary spending, amortized costs, recurring entries, liabilities,
and asset growth.

The implementation includes the PostgreSQL schema, Raspberry Pi ARM64 Compose
deployment, Email/Password authentication, financial CRUD APIs, DCA contribution
history, timezone-aware analytics, and an installable responsive React PWA.

## Start here

| Goal | Guide |
|---|---|
| Understand the product and financial examples | [Product context](docs/PROJECT_CONTEXT.md) |
| Resume work or plan a change | [Current state](docs/CURRENT_STATE.md) · [Roadmap](docs/ROADMAP.md) |
| Work with Codex | [Agent instructions](AGENTS.md) · [Decisions](docs/DECISIONS.md) |
| Trace a feature | [Structure](docs/project-structure.md) · [API](docs/api.md) · [Authentication](docs/authentication.md) |
| Change the UI | [Design system](docs/DESIGN_SYSTEM.md) · [Frontend](docs/frontend.md) · [Public site](docs/public-website.md) |
| Configure banking | [Integration](docs/banking-integration.md) · [Owner rollout](docs/banking-owner-rollout.md) |
| Operate the service | [Deployment](docs/deployment.md) · [Pi maintenance](docs/pi-maintenance.md) |

For a ChatGPT Project, start with product context, current state and the roadmap.
Add topic guides as needed. Refresh uploaded copies at milestones. Keep secrets,
cookies, personal data and operational details out of shared project sources.

## Local development

Use Node 22 and Docker Compose. Review [.env.example](.env.example) and create
a private `.env` with local database credentials. Use a fresh development volume.
For an existing database, review the deployment guide before starting.

```bash
npm ci
npm run typecheck
npm run test:client
npm run build
docker compose up -d --build
```

The Compose service named `auth-test` runs the full suite. Set `TEST_DATABASE_URL`
to a disposable, initialized database reachable from the test container.
If unset or empty, the app falls back to `DATABASE_URL`.

```bash
docker compose --profile test run --rm --build auth-test
```
