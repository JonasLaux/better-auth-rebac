export type Rules = Record<string, Record<string, readonly string[]>>;
type Resource<P> = keyof P & string;
type Action<P extends Rules, R extends Resource<P>> = P[R][keyof P[R] & string][number];

export type Permission<P extends Rules> = {
  [R in Resource<P>]: { resource: R; action: Action<P, R> }
}[Resource<P>];

export type Role<P extends Rules> = {
  [R in Resource<P>]: { resource: R; role: keyof P[R] & string }
}[Resource<P>];

export type Target<P extends Rules> = Role<P> & { id: string };
export type Grant<P extends Rules> = Target<P> & { tenantId: string; subject: string | Target<P> };
export type Check<P extends Rules> = Permission<P> & { tenantId: string; id: string; userId: string };
export type Cleanup<P extends Rules> = { tenantId: string } &
  ({ userId: string; resource?: never; id?: never } | { resource: Resource<P>; id: string; userId?: never });

export type Policy<P extends Rules> = {
  rules: P;
  permissions: { [R in Resource<P>]: { [A in Action<P, R>]: { resource: R; action: A } } };
  roles: { [R in Resource<P>]: { [K in keyof P[R] & string]: { resource: R; role: K } } };
};

function name(value: unknown): asserts value is string {
  if (typeof value !== "string" || !/^[a-zA-Z][a-zA-Z0-9_-]{0,99}$/.test(value))
    throw new TypeError("Invalid resource, role or action name");
}

export function record(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function definePolicy<const P extends Rules>(rules: P): Policy<P> {
  if (!record(rules)) throw new TypeError("Expected a policy object");
  const permissions: Record<string, Record<string, Permission<Rules>>> = Object.create(null);
  const roles: Record<string, Record<string, Role<Rules>>> = Object.create(null);
  for (const [resource, grants] of Object.entries(rules)) {
    name(resource);
    if (!record(grants)) throw new TypeError("Expected a role map");
    const actionsForResource: Record<string, Permission<Rules>> = Object.create(null);
    const rolesForResource: Record<string, Role<Rules>> = Object.create(null);
    permissions[resource] = actionsForResource;
    roles[resource] = rolesForResource;
    for (const [role, actions] of Object.entries(grants)) {
      name(role);
      if (!Array.isArray(actions)) throw new TypeError("Expected an action list");
      rolesForResource[role] = { resource, role };
      for (const action of actions) {
        name(action);
        actionsForResource[action] = { resource, action };
      }
    }
  }
  // Object.entries loses literal keys. The maps above mirror the checked policy.
  return { rules, permissions, roles } as Policy<P>;
}
