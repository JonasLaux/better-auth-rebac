# Better Auth ReBAC

This is a strict TypeScript plugin for Better Auth. Keep the published package
free of additional runtime dependencies. Express and database drivers belong
in the example and tests.

Before editing the plugin, read [src/AGENTS.md](src/AGENTS.md) for the
authorization and storage rules. The [README](README.md) describes the public
API. Keep its examples in sync with changes to that API.

## Verify changes

- Use Node 24 and the pnpm version pinned in `package.json`. Install with
  `pnpm install --frozen-lockfile`.
- Run `pnpm test` after code changes. Tests import the built package by name,
  so running Node directly can exercise stale output. The script builds first,
  type-checks the tests and example, then runs the suite.
- For SQL or schema changes, set `RELATIONS_TEST_DATABASE_URL` to a disposable
  PostgreSQL database before testing. The native test migrates the database
  and writes grants. Without the variable it skips, even if PGlite tests pass.
- For packaging changes, run `pnpm pack` and inspect the archive. A stable
  version bump on `main` publishes to npm. See [Contributing](CONTRIBUTING.md)
  before changing the version.
