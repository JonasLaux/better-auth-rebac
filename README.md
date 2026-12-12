![Better Auth ReBAC — Relationship-based authorization](https://raw.githubusercontent.com/JonasLaux/better-auth-rebac/main/.github/assets/social-preview.jpg)

<p align="center">
  <a href="https://www.npmjs.com/package/better-auth-rebac"><img alt="npm version" src="https://img.shields.io/npm/v/better-auth-rebac?color=00ad78&label=npm"></a>
  <a href="https://github.com/JonasLaux/better-auth-rebac/actions/workflows/ci.yml"><img alt="Test status" src="https://github.com/JonasLaux/better-auth-rebac/actions/workflows/ci.yml/badge.svg?branch=main"></a>
  <img alt="PostgreSQL 13 and above" src="https://img.shields.io/badge/PostgreSQL-13%2B-4169E1">
  <a href="LICENSE"><img alt="MIT license" src="https://img.shields.io/badge/license-MIT-blue"></a>
</p>

**Give a team read access to a ledger. Let one person approve payments.** Better Auth ReBAC is a community plugin for [Better Auth](https://www.better-auth.com/) that lets you assign roles to users and teams on individual objects.

**One PostgreSQL table · One query per permission check · Zero added runtime dependencies**

```sh
pnpm add better-auth-rebac
```

[Quick start](#quick-start) · [How it works](#how-it-works) · [Server API](#server-api) · [Express example](example/app.ts) · [Security](SECURITY.md)

## How it works

The same person can have access through a team and through a direct grant. Here are Alice’s two paths to the HQ ledger.

```mermaid
flowchart LR
    Alice -->|member of| Accounting
    Accounting -->|analyst| HQ[HQ ledger]
    Alice -->|admin| HQ
```

Remove Alice’s admin grant and she can still read the ledger through Accounting. Remove her team membership too and she loses access. Each check evaluates both paths in the same tenant using a single [SQL statement](src/relations.ts).

Your policy defines which actions a role permits. TypeScript carries those choices into your routes.

```ts
app.get("/finance/:id", allow(permissions.finance.read), getLedger);
app.post("/finance/:id/pay", allow(permissions.finance.pay), payInvoice);
```

The [Express example](example/app.ts) defines `allow` in the application. It gets the user from the Better Auth session, takes the object ID from the route, and returns `401` for a missing session or `403` for a denied permission.

## Quick start

### 1. Install

Use an ESM application with Node 22+, Better Auth 1.7.30 or later in the 1.x series, and PostgreSQL 13+ through `pg.Pool`.

| Package manager | Command |
| --- | --- |
| pnpm | `pnpm add better-auth-rebac` |
| npm | `npm install better-auth-rebac` |
| Yarn | `yarn add better-auth-rebac` |

### 2. Define your policy

In `auth.ts`, group roles by resource and list the actions each role permits. A role with an empty list represents membership.

```ts
import { betterAuth } from "better-auth";
import { definePolicy, relations } from "better-auth-rebac";
import { Pool } from "pg";

export const policy = definePolicy({
  team: { member: [] },
  finance: { analyst: ["read"], admin: ["read", "pay"] },
});

export const { permissions, roles } = policy;

export const auth = betterAuth({
  database: new Pool({ connectionString: process.env.DATABASE_URL }),
  plugins: [relations({ policy })],
});
```

### 3. Migrate

For a fresh installation, run the Better Auth CLI from your application directory. Users upgrading from beta.0 or beta.1 should [upgrade the table first](#upgrade-from-beta0-or-beta1).

```sh
pnpm dlx auth@latest migrate
```

Review the new `authRelation` table and its two indexes. Queries use the configured PostgreSQL pool, default table and column names, and the same search path as migrations. For a custom PostgreSQL dialect, supply a compatible query client for the same database with `relations({ policy, db })`.

### 4. Share a ledger with a team

Run grants only in trusted server code after checking who may manage access. Replace the example IDs with your own Better Auth user ID, tenant, team and ledger IDs.

```ts
import { auth, roles } from "./auth.js";

const tenantId = "acme";
const team = { ...roles.team.member, id: "accounting" };
const ledger = { tenantId, id: "hq" };

await auth.api.grantRelation({ body: { tenantId, ...team, subject: "alice" } });
await auth.api.grantRelation({
  body: { ...ledger, ...roles.finance.analyst, subject: team },
});

const admin = { ...ledger, ...roles.finance.admin, subject: "alice" };
await auth.api.grantRelation({ body: admin });
```

### 5. Check access on the server

Derive the user ID from the session and the tenant from trusted application context.

```ts
import { auth, permissions } from "./auth.js";

export async function canPay(headers: Headers, tenantId: string, id: string) {
  const session = await auth.api.getSession({ headers });
  if (!session) return false;

  const { allowed } = await auth.api.checkRelation({
    body: { tenantId, id, ...permissions.finance.pay, userId: session.user.id },
  });
  return allowed;
}
```

### 6. Revoke a grant

Back in the code that assigned the role, pass the same grant to `revokeRelation`.

```ts
await auth.api.revokeRelation({ body: admin });
```

| Alice's access to HQ | Read | Pay |
| --- | :---: | :---: |
| Accounting member | Yes | No |
| Member with a direct admin grant | Yes | Yes |
| After revoking admin | Yes | No |
| After also leaving Accounting | No | No |

## Server API

All methods are server-only. Authenticate the caller and authorize grant management in your application. The plugin does not expose public HTTP routes. Invalid inputs and database failures throw.

| Method on `auth.api` | Behavior |
| --- | --- |
| `grantRelation` | Assign a role to a user ID or a group of direct role holders. Repeated grants are idempotent. |
| `checkRelation` | Return `{ allowed: boolean }` for one action on one object. |
| `revokeRelation` | Remove the exact grant. Other matching grants still apply. |
| `clearRelations` | Remove a user's grants or both incoming and outgoing grants for an object in one tenant. |

Use `as const` for extracted policy literals. Standard Schema validators check inputs at runtime. Resource, role and action names start with an ASCII letter and contain up to 100 ASCII letters, digits, underscores or hyphens. IDs are nonempty strings up to 200 UTF-16 code units.

## Tenant isolation and cleanup

- **Tenant scope** — Resolve `tenantId` from trusted application context. All objects in a grant belong to that tenant. Verify tenant membership separately where required.
- **Object scope** — Use the same object ID for the check and the business operation. A later write can race with a revocation because each operation runs in a separate statement.
- **Group depth** — Only direct members inherit a group's role. Nested groups do not propagate access.

Call the appropriate cleanup method during deletion, before IDs can be reused.

```ts
// Remove Alice's direct roles and memberships in Acme.
await auth.api.clearRelations({ body: { tenantId, userId: "alice" } });

// Remove roles on the team and grants made to its members.
await auth.api.clearRelations({ body: { tenantId, resource: "team", id: "accounting" } });
```

> [!IMPORTANT]
> Cleanup is explicit. Repeat it for each affected tenant when deleting a user globally. Revoke grants before removing a role or resource from the policy. Reusing an ID or restoring a role can reactivate old grants.

## Upgrade from beta.0 or beta.1

Starting with beta.2, every operation requires a tenant ID. Replace `relations(pool, rules)` with `relations({ policy: definePolicy(rules) })`. Existing tables also require a data migration.

1. Back up the database, stop old application instances and verify the legacy unique index name against `migrations/beta-2.sql`.
2. **Only if all legacy grants belong to one tenant**, use a single psql session to run `SET relations.legacy_tenant = 'acme';` with the correct tenant ID, then `\i migrations/beta-2.sql`. The file is in the package root. The transaction replaces the old uniqueness rule. For multiple tenants, prepare a reviewed per-row mapping instead. Never assign mixed grants to one tenant.
3. Review the Better Auth migration and verify each tenant's grants before restarting. Old application versions cannot safely read the upgraded table.

## Development

Use Node 24 and the pnpm version pinned in `package.json`.

```sh
pnpm install --frozen-lockfile
pnpm test
pnpm pack
```

The pack step builds the typed ESM distribution. The plugin imports only Better Auth and local modules.

The source checkout includes [the Express app](example/app.ts) and [the HTTP tests](test/company.test.ts). The Express example uses one fixed tenant, a disposable secret, automatic migrations and stub handlers. The HTTP test signs in six employees, verifies 48 permission decisions and checks logout and revocation. Use a stable secret, managed migrations and CSRF protection for state-changing routes in a deployed application.

Set `RELATIONS_TEST_DATABASE_URL` to a **disposable PostgreSQL database** to include the native pool integration test. It runs migrations and writes test grants. Without this variable the native test is skipped. CI uses PostgreSQL 17.

### Publishing

Bump the stable version in `package.json` and merge it into `main`. The [release workflow](https://github.com/JonasLaux/better-auth-rebac/actions/workflows/publish.yml) runs the tests, publishes the tested archive to npm as `latest` via Trusted Publishing, verifies a fresh install and creates a GitHub release. Unchanged versions and prereleases skip automatic publishing.

Manual runs require the exact stable version and default to `dry-run`. Use `verify-registry` to check an existing npm release or `publish` to retry an unpublished version.

## License

[MIT](LICENSE). Inspired by [Zanzibar](https://research.google/pubs/zanzibar-googles-consistent-global-authorization-system/) and [Better Auth plugins](https://www.better-auth.com/docs/concepts/plugins).
