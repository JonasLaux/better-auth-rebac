# Contributing to Better Auth ReBAC

## Local development

Use Node 24 and the pnpm version pinned in `package.json`.

```sh
pnpm install --frozen-lockfile
pnpm test
pnpm pack
```

The pack step builds the typed ESM distribution. The plugin imports only Better Auth and local modules.

The source checkout includes [the Express app](example/app.ts) and [the HTTP tests](test/company.test.ts). The Express example uses one fixed tenant, a disposable secret, automatic migrations and stub handlers. The HTTP test signs in six employees, verifies 48 permission decisions and checks logout and revocation. Use a stable secret, managed migrations and CSRF protection for state-changing routes in a deployed application.

Set `RELATIONS_TEST_DATABASE_URL` to a **disposable PostgreSQL database** to include the native pool integration test. It runs migrations and writes test grants. Without this variable the native test is skipped. CI uses PostgreSQL 17.

## Publishing a release

Bump the stable version in `package.json` and merge it into `main`. The [release workflow](https://github.com/JonasLaux/better-auth-rebac/actions/workflows/publish.yml) runs the tests, publishes the tested archive to npm as `latest` via Trusted Publishing, verifies a fresh install and creates a GitHub release. Unchanged versions and prereleases skip automatic publishing.

Manual runs require the exact stable version and default to `dry-run`. Use `verify-registry` to check an existing npm release or `publish` to retry an unpublished version.
