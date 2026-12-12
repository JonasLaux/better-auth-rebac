# Plugin implementation

Follow the [repository guide](../AGENTS.md) for setup and checks.

## Policy and endpoints

- Derive valid resource, role and action combinations from `definePolicy` in
  `policy.ts`. Preserve literal inference through the Better Auth registry.
  Add a negative `@ts-expect-error` case when changing the type contract.
- Keep relation endpoints server-only. Pair type changes with runtime input
  checks in `index.ts` and `schema.ts`. Callers can bypass TypeScript.

## PostgreSQL

- Scope reads, writes and cleanup by tenant. In inherited checks, match the
  membership tenant to the grant tenant even when object IDs coincide.
- Keep permission checks to one parameterized query for direct grants and
  one level of inheritance. A stored role removed from the policy must no
  longer confer access.
- Keep the unique index in `schema.ts` aligned with the tuple columns in
  `relations.ts`. Test duplicate grants and identical tuples in two tenants
  in [relations.test.ts](../test/relations.test.ts).
