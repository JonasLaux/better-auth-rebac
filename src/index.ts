import type { BetterAuthPlugin } from "better-auth";
import { createAuthEndpoint } from "better-auth/api";
import type { Check, Cleanup, Grant, Policy, Rules } from "./policy.js";
import { id, schema, server, shape } from "./schema.js";
import { database, type Postgres } from "./relations.js";

export { definePolicy, type Permission, type Role, type Grant, type Check, type Cleanup } from "./policy.js";

declare module "better-auth" {
  interface BetterAuthPluginRegistry<AuthOptions, Options> {
    relations: {
      // Generic contexts pass never for Options. Keep the creator available there too.
      creator: [Options] extends [{ policy: Policy<infer P> }] ? typeof relations<P> : typeof relations;
    };
  }
}

export function relations<const P extends Rules>({ policy, db }: {
  policy: Policy<P>;
  db?: Postgres;
}) {
  const activeRoles: string[] = [];
  const permissions = new Map<string, string[]>();
  for (const [resource, roles] of Object.entries(policy.rules)) {
    for (const [role, actions] of Object.entries(roles)) {
      activeRoles.push(`${resource}:${role}`);
      for (const action of actions) {
        const key = `${resource}:${action}`;
        permissions.set(key, [...(permissions.get(key) ?? []), role]);
      }
    }
  }

  const known = (value: Record<string, unknown>) =>
    id(value.id) && id(value.resource) && id(value.role) &&
    Object.hasOwn(policy.roles, value.resource) && Object.hasOwn(policy.roles[value.resource]!, value.role);

  const edge = server<Grant<P>>(v =>
    shape(v, "tenantId", "resource", "id", "role", "subject") && id(v.tenantId) && known(v) &&
    (id(v.subject) || (shape(v.subject, "resource", "id", "role") && known(v.subject))));
  const check = server<Check<P>>(v =>
    shape(v, "tenantId", "resource", "id", "action", "userId") &&
    id(v.tenantId) && id(v.id) && id(v.userId) && id(v.resource) && id(v.action) &&
    !v.resource.includes(":") && permissions.has(`${v.resource}:${v.action}`));
  const cleanup = server<Cleanup<P>>(v =>
    (shape(v, "tenantId", "userId") && id(v.tenantId) && id(v.userId)) ||
    (shape(v, "tenantId", "resource", "id") && id(v.tenantId) && id(v.id) &&
      id(v.resource) && Object.hasOwn(policy.rules, v.resource)));

  return {
    id: "relations",
    options: { policy },
    schema,
    endpoints: {
      grantRelation: createAuthEndpoint(edge, async ({ body, context }) => {
        await database(context.options, db).grant(body);
        return { success: true };
      }),
      revokeRelation: createAuthEndpoint(edge, async ({ body, context }) => {
        await database(context.options, db).revoke(body);
        return { success: true };
      }),
      checkRelation: createAuthEndpoint(check, async ({ body, context }) => {
        const roles = permissions.get(`${body.resource}:${body.action}`) ?? [];
        return { allowed: await database(context.options, db).check(body, roles, activeRoles) };
      }),
      clearRelations: createAuthEndpoint(cleanup, async ({ body, context }) => {
        await database(context.options, db).clear(body);
        return { success: true };
      }),
    },
  } satisfies BetterAuthPlugin;
}
