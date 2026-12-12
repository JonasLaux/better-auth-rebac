import type { AuthContext, BetterAuthPluginRegistryIdentifier } from "better-auth";
import type { relations } from "better-auth-rebac";

// Shared middleware may have a context without a concrete application policy.
export function lookup(ctx: AuthContext) {
  const id: BetterAuthPluginRegistryIdentifier = "relations";
  const plugin = ctx.getPlugin(id);
  plugin satisfies ReturnType<typeof relations> | null;
  return plugin?.endpoints.checkRelation;
}
