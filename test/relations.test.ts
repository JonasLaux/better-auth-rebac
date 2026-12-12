import assert from "node:assert/strict";
import test from "node:test";
import { betterAuth } from "better-auth";
import { getMigrations } from "better-auth/db/migration";
import { PGlite } from "@electric-sql/pglite";
import { PGliteDialect } from "kysely";
import { Pool } from "pg";
import { definePolicy, relations } from "better-auth-rebac";

const policy = definePolicy({
  document: { editor: ["read", "edit"], viewer: ["read"] },
  team: { member: ["join"], lead: ["manage"] },
});

test("Better Auth migration and server API", async t => {
  const client = new PGlite();
  const dialect = new PGliteDialect({ pglite: client });
  t.after(() => client.close());
  const options = {
    database: { dialect, type: "postgres" as const },
    baseURL: "http://localhost:3000",
    secret: "some-long-test-secret-key-for-better-auth",
    plugins: [relations({ db: client, policy })],
  };
  await (await getMigrations(options)).runMigrations();
  const auth = betterAuth(options);
  const plugin = (await auth.$context).getPlugin("relations");
  assert(plugin);
  assert.equal(plugin.options.policy, policy);
  const edit: "edit" = plugin.options.policy.permissions.document.edit.action;
  assert.equal(edit, "edit");
  // @ts-expect-error a team action is not a document permission
  assert.equal(plugin.options.policy.permissions.document.join, undefined);
  // @ts-expect-error only registered endpoints are available
  assert.equal(plugin.endpoints.deleteRelation, undefined);
  for (const endpoint of Object.values(plugin.endpoints)) {
    assert.equal(endpoint.path, undefined);
  }
  const { grantRelation, revokeRelation, checkRelation } = auth.api;
  const doc = { tenantId: "a", resource: "document", id: "1" } as const;
  const team = { resource: "team", id: "1", role: "member" } as const;
  const read = { ...doc, action: "read", userId: "alice" } as const;
  const direct = { ...doc, role: "viewer", subject: "alice" } as const;
  const group = { ...doc, role: "editor", subject: team } as const;
  const member = { tenantId: "a", ...team, subject: "alice" } as const;
  const canRead = async () => (await checkRelation({ body: read })).allowed;

  assert.equal(await canRead(), false);
  await Promise.all([grantRelation({ body: direct }), grantRelation({ body: direct })]);
  assert.equal((await client.query('SELECT * FROM "authRelation"')).rows.length, 1);
  assert.equal(await canRead(), true);
  assert.equal((await checkRelation({ body: { ...read, action: "edit" } })).allowed, false);
  assert.equal((await checkRelation({ body: { ...read, id: "2" } })).allowed, false);
  await revokeRelation({ body: direct });
  assert.equal(await canRead(), false);
  await grantRelation({ body: group });
  assert.equal(await canRead(), false);
  await grantRelation({ body: { ...member, role: "lead" } });
  assert.equal(await canRead(), false);
  await grantRelation({ body: { ...member, subject: { ...team, id: "2" } } });
  await grantRelation({ body: { ...member, id: "2" } });
  assert.equal(await canRead(), false);
  await grantRelation({ body: member });
  assert.equal(await canRead(), true);
  assert.equal((await checkRelation({ body: { ...read, userId: "bob" } })).allowed, false);
  assert.equal((await checkRelation({ body: { ...read, action: "edit" } })).allowed, true);
  const changed = betterAuth({
    ...options,
    plugins: [relations({ db: client, policy: definePolicy({ document: policy.rules.document }) })],
  });
  assert.equal((await changed.api.checkRelation({ body: read })).allowed, false);
  await revokeRelation({ body: group });
  assert.equal(await canRead(), false);
  await grantRelation({ body: group });
  await revokeRelation({ body: member });
  assert.equal(await canRead(), false);

  const { clearRelations } = auth.api;
  await grantRelation({ body: { ...member, tenantId: "b" } });
  assert.equal(await canRead(), false);
  await grantRelation({ body: { ...group, tenantId: "b" } });
  const inB = async () => (await checkRelation({ body: { ...read, tenantId: "b" } })).allowed;
  assert.equal(await inB(), true);
  await grantRelation({ body: member });
  await clearRelations({ body: { tenantId: "a", resource: "team", id: "1" } });
  await grantRelation({ body: member });
  assert.equal(await canRead(), false);
  await clearRelations({ body: { tenantId: "a", userId: "alice" } });
  await grantRelation({ body: group });
  assert.equal(await canRead(), false);
  assert.equal(await inB(), true);
  await assert.rejects(clearRelations({ body: { tenantId: "", userId: "alice" } }));
  // @ts-expect-error tenant required
  await assert.rejects(clearRelations({ body: { userId: "alice" } }));
  // @ts-expect-error no team actions on documents
  assert.equal(policy.permissions.document.join, undefined);
  // @ts-expect-error unknown resource
  assert.equal(policy.roles.documents, undefined);
  // @ts-expect-error team actions cannot be checked on documents
  await assert.rejects(checkRelation({ body: { ...read, action: "join" } }));
  // @ts-expect-error team roles cannot be granted on documents
  await assert.rejects(grantRelation({ body: { ...direct, role: "lead" } }));
  // @ts-expect-error subject roles are also tied to their resource
  await assert.rejects(grantRelation({ body: { ...group, subject: { ...team, role: "viewer" } } }));
  await assert.rejects(grantRelation({ body: { ...direct, subject: "" } }));
});

for (const generateId of ["serial", "uuid"] as const) {
  test(`${generateId} primary keys`, async t => {
    const client = new PGlite();
    const dialect = new PGliteDialect({ pglite: client });
    t.after(() => client.close());
    const options = {
      database: { dialect, type: "postgres" as const },
      baseURL: "http://localhost:3000",
      secret: "some-long-test-secret-key-for-better-auth",
      advanced: { database: { generateId } },
      plugins: [relations({ db: client, policy })],
    };
    await (await getMigrations(options)).runMigrations();
    const { api } = betterAuth(options);
    await api.grantRelation({ body: { tenantId: "a", resource: "team", id: "1", role: "member", subject: "2" } });
    assert.equal((await api.checkRelation({
      body: { tenantId: "a", resource: "team", id: "1", action: "join", userId: "2" },
    })).allowed, true);
  });
}

test("native PostgreSQL pool, parallel grants and isolated cleanup", {
  skip: !process.env.RELATIONS_TEST_DATABASE_URL,
}, async t => {
  const pool = new Pool({ connectionString: process.env.RELATIONS_TEST_DATABASE_URL });
  t.after(() => pool.end());
  const options = {
    database: pool,
    baseURL: "http://localhost:3000",
    secret: "some-long-test-secret-key-for-better-auth",
    plugins: [relations({ policy })],
  };
  await (await getMigrations(options)).runMigrations();
  const { api } = betterAuth(options);
  const tenantId = crypto.randomUUID();
  const other = crypto.randomUUID();
  const doc = { tenantId, id: "1" };
  const team = { ...policy.roles.team.member, id: "1" };
  const member = { tenantId, ...team, subject: "alice" };
  const group = { ...doc, ...policy.roles.document.editor, subject: team };
  const read = { ...doc, ...policy.permissions.document.read, userId: "alice" };
  const allowed = async () => (await api.checkRelation({ body: read })).allowed;

  await Promise.all(Array.from({ length: 8 }, () => api.grantRelation({ body: group })));
  const result = await pool.query('SELECT id FROM "authRelation" WHERE "tenantId" = $1', [tenantId]);
  assert.equal(result.rowCount, 1);
  await api.grantRelation({ body: { ...member, tenantId: other } });
  assert.equal(await allowed(), false);
  await api.grantRelation({ body: member });
  assert.equal(await allowed(), true);
  await api.revokeRelation({ body: { ...member, tenantId: other } });
  assert.equal(await allowed(), true);
  await api.clearRelations({ body: { tenantId, userId: "alice" } });
  assert.equal(await allowed(), false);
  await api.grantRelation({ body: member });
  await api.clearRelations({ body: { tenantId, resource: "team", id: "1" } });
  assert.equal(await allowed(), false);
  assert.equal((await pool.query('SELECT id FROM "authRelation" WHERE "tenantId" = $1', [tenantId])).rowCount, 0);
});

test("beta.1 upgrade preserves grants and permits identical tuples in a second tenant", async t => {
  const db = new PGlite();
  t.after(() => db.close());
  const plugin = relations({ policy, db });
  const { tenantId, ...fields } = plugin.schema.authRelation.fields;
  const legacy = { fields, indexes: [{
    fields: ["resource", "objectId", "role", "subjectType", "subjectId", "subjectRole"],
    unique: true,
  }] } as const;
  const options = {
    database: { dialect: new PGliteDialect({ pglite: db }), type: "postgres" as const },
    baseURL: "http://localhost:3000",
    secret: "some-long-test-secret-key-for-better-auth",
    plugins: [plugin],
  };
  await (await getMigrations({ ...options, plugins: [{ id: "relations", schema: { authRelation: legacy } }] })).runMigrations();
  await db.exec(`INSERT INTO "authRelation" VALUES ('1','document','1','viewer','','alice','');
    SET relations.legacy_tenant = 'a';`);
  const { readFile } = await import("node:fs/promises");
  await db.exec(await readFile(new URL("../migrations/beta-2.sql", import.meta.url), "utf8"));
  assert.match(await (await getMigrations(options)).compileMigrations(), /^[;\s]*$/);
  const { api } = betterAuth(options);
  const read = { ...policy.permissions.document.read, id: "1", userId: "alice" };
  assert.equal((await api.checkRelation({ body: { ...read, tenantId: "a" } })).allowed, true);
  assert.equal((await api.checkRelation({ body: { ...read, tenantId: "b" } })).allowed, false);
  await api.grantRelation({ body: { ...policy.roles.document.viewer, id: "1", subject: "alice", tenantId: "b" } });
  assert.equal((await api.checkRelation({ body: { ...read, tenantId: "b" } })).allowed, true);
});
