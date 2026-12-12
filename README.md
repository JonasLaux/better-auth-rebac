# Better Auth ReBAC

[![Tests](https://github.com/JonasLaux/better-auth-rebac/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/JonasLaux/better-auth-rebac/actions/workflows/ci.yml)
[![MIT license](https://img.shields.io/badge/license-MIT-blue)](LICENSE)
![PostgreSQL 13+](https://img.shields.io/badge/PostgreSQL-13%2B-4169E1)
[![npm](https://img.shields.io/npm/v/better-auth-rebac)](https://www.npmjs.com/package/better-auth-rebac)

**Give a user or a team a role on a specific object.** This community plugin for [Better Auth](https://www.better-auth.com/) combines role-based permissions with relationships stored in your existing PostgreSQL database.

```ts
app.get("/finance/:id", allow(permissions.finance.read), getLedger);
app.post("/finance/:id/pay", allow(permissions.finance.pay), payInvoice);
```

[Quick start](#quick-start) · [Server API](#server-api) · [Express example](example/app.ts) · [Security](SECURITY.md)

- **Typed from one policy.** TypeScript infers valid actions and roles for each resource.
- **Direct and inherited access.** Share a ledger with Accounting and give one person permission to pay.
- **One table and one SQL statement per decision.** Each query checks grants and membership within the same tenant.
- **Zero added runtime dependencies.** Better Auth is the only peer dependency.

## Quick start

### 1. Install

Use an ESM application with Node 22+, Better Auth 1.7.30 or later in the 1.x series, and PostgreSQL 13+ through `pg.Pool`.

```sh
pnpm add better-auth-rebac
```

With npm, run `npm install better-auth-rebac`.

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

Alice joins Accounting. All Accounting members can read the HQ ledger. Only Alice receives a direct admin grant.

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

Revoking the direct grant leaves Alice's team membership intact.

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

Every operation requires a trusted tenant ID. Resolve it from verified application context. All objects in a grant belong to that tenant. Check membership in the tenant separately where required. Use the same ID for the permission check and the business operation. A direct user grant or a grant to a set of direct members can authorize access. Additional nesting does not propagate.

Call the appropriate cleanup method during deletion, before IDs can be reused.

```ts
// Remove Alice's direct roles and memberships in Acme.
await auth.api.clearRelations({ body: { tenantId, userId: "alice" } });

// Remove roles on the team and grants made to its members.
await auth.api.clearRelations({ body: { tenantId, resource: "team", id: "accounting" } });
```

Cleanup is explicit. Repeat for each affected tenant on global user deletion. Polymorphic references have no foreign keys. Revoke obsolete grants before removing a policy role or resource. Restoring a role or reusing an ID can reactivate old grants. Each method runs a separate statement. A check and a later business write are separate operations and can race with revocation. This is a small subset of Zanzibar's relationship model, without recursion or distributed consistency tokens.

## Upgrade from beta.0 or beta.1

This release changes the plugin configuration and requires a tenant on every operation. Replace `relations(pool, rules)` with `relations({ policy: definePolicy(rules) })`. Existing tables also require a data migration.

1. Back up the database, stop old application instances and verify the legacy unique index name against `migrations/beta-2.sql`.
2. **Only if all legacy grants belong to one tenant**, use a single psql session to run `SET relations.legacy_tenant = 'acme';` with the correct tenant ID, then `\i migrations/beta-2.sql`. The file is in the package root. The transaction replaces the old uniqueness rule. For multiple tenants, prepare a reviewed per-row mapping instead. Never assign mixed grants to one tenant.
3. Review the Better Auth migration and verify each tenant's grants before restarting. Old application versions cannot safely read the upgraded table.

## Development

Use Node 24 and the pnpm version pinned in `package.json`. Run `pnpm install --frozen-lockfile`, `pnpm test`, then `pnpm pack`. The pack step builds the typed ESM distribution automatically. Express, pg, Kysely, TypeScript and PGlite are development dependencies. The plugin imports only Better Auth and local modules.

The source checkout includes [the Express app](example/app.ts) and [the HTTP tests](test/company.test.ts). The Express example uses one fixed tenant, a disposable secret, automatic migrations and stub handlers. The HTTP test signs in six employees, verifies 48 permission decisions and checks logout and revocation. Use a stable secret, managed migrations and CSRF protection for state-changing routes in a deployed application.

Set `RELATIONS_TEST_DATABASE_URL` to a **disposable PostgreSQL database** to include the native pool integration test. It runs migrations and writes test grants. Without this variable the native test is skipped. CI uses PostgreSQL 17.

### Publishing

Run the [release workflow](https://github.com/JonasLaux/better-auth-rebac/actions/workflows/publish.yml) on `main` with the exact stable version from `package.json`. It tests and packs the code before checking the archive. The default is a dry run. Choose `publish` to publish the tested archive as `latest` via npm Trusted Publishing and verify a fresh install. Choose `verify-registry` to repeat the checks without publishing. No stored npm token is required.

Released under the MIT license. Inspired by [Zanzibar](https://research.google/pubs/zanzibar-googles-consistent-global-authorization-system/) and [Better Auth plugins](https://www.better-auth.com/docs/concepts/plugins).
