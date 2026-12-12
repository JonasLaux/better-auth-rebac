import type { BetterAuthOptions } from "better-auth";
import type { Check, Cleanup, Grant, Rules } from "./policy.js";

export interface Postgres {
  query(sql: string, values: unknown[]): Promise<{ rows: unknown[] }>;
}

function postgres(value: unknown): value is Postgres {
  return typeof value === "object" && value !== null && "query" in value && typeof value.query === "function";
}

function tuple({ tenantId, resource, id, role, subject }: Grant<Rules>) {
  // Empty subject type and role identify a direct user.
  return [tenantId, resource, id, role, ...(typeof subject === "string"
    ? ["", subject, ""]
    : [subject.resource, subject.id, subject.role])];
}

const columns = '("tenantId", resource, "objectId", role, "subjectType", "subjectId", "subjectRole")';

export function database(options: BetterAuthOptions, override?: Postgres) {
  const db = override ?? options.database;
  if (!postgres(db)) throw new TypeError("Relations requires a PostgreSQL pool");
  const serial = options.advanced?.database?.generateId === "serial";

  return {
    grant(body: Grant<Rules>) {
      return db.query(`INSERT INTO "authRelation"
        ("tenantId", resource, "objectId", role, "subjectType", "subjectId", "subjectRole", id)
        VALUES ($1,$2,$3,$4,$5,$6,$7,${serial ? "DEFAULT" : "gen_random_uuid()"})
        ON CONFLICT ${columns} DO NOTHING`, tuple(body));
    },
    revoke(body: Grant<Rules>) {
      return db.query(`DELETE FROM "authRelation"
        WHERE ${columns} = ($1,$2,$3,$4,$5,$6,$7)`, tuple(body));
    },
    clear(body: Cleanup<Rules>) {
      if (Object.hasOwn(body, "userId")) {
        return db.query(`DELETE FROM "authRelation"
          WHERE "tenantId" = $1 AND "subjectType" = '' AND "subjectId" = $2`,
          [body.tenantId, body.userId]);
      }
      return db.query(`DELETE FROM "authRelation" WHERE "tenantId" = $1 AND (
        (resource = $2 AND "objectId" = $3) OR ("subjectType" = $2 AND "subjectId" = $3)
      )`, [body.tenantId, body.resource, body.id]);
    },
    async check(body: Check<Rules>, roles: string[], active: string[]) {
      const result = await db.query(`SELECT 1 FROM "authRelation" g
        WHERE g."tenantId" = $1 AND g.resource = $2 AND g."objectId" = $3
          AND g.role = ANY($4::text[]) AND (
            (g."subjectType" = '' AND g."subjectId" = $5)
            OR EXISTS (
              SELECT 1 FROM "authRelation" m
              WHERE m."tenantId" = g."tenantId"
                AND (m.resource || ':' || m.role) = ANY($6::text[])
                AND m.resource = g."subjectType" AND m."objectId" = g."subjectId"
                AND m.role = g."subjectRole" AND m."subjectType" = '' AND m."subjectId" = $5
            )
          ) LIMIT 1`, [body.tenantId, body.resource, body.id, roles, body.userId, active]);
      return result.rows.length === 1;
    },
  };
}
