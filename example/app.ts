import { PGlite } from "@electric-sql/pglite";
import { betterAuth } from "better-auth";
import { getMigrations } from "better-auth/db/migration";
import { fromNodeHeaders, toNodeHandler } from "better-auth/node";
import { definePolicy, relations, type Permission } from "better-auth-rebac";
import express, { type RequestHandler } from "express";
import { PGliteDialect } from "kysely";

export const policy = definePolicy({
  team: { member: [] },
  order: { seller: ["read"], admin: ["read", "approve"] },
  finance: { analyst: ["read"], admin: ["read", "pay"] },
  hr: { manager: ["read", "hire"] },
});
const { permissions } = policy;

export async function company(baseURL: string, db: PGlite) {
  const options = {
    baseURL,
    secret: crypto.randomUUID() + crypto.randomUUID(),
    database: { type: "postgres" as const, dialect: new PGliteDialect({ pglite: db }) },
    emailAndPassword: { enabled: true },
    plugins: [relations({ policy, db })],
  };
  await (await getMigrations(options)).runMigrations();
  const auth = betterAuth(options);
  const app = express();
  app.all("/api/auth/*splat", toNodeHandler(auth));

  function allow(permission: Permission<typeof policy.rules>): RequestHandler<{ id: string }> {
    return async (req, res, next) => {
      const session = await auth.api.getSession({ headers: fromNodeHeaders(req.headers) });
      if (!session) return res.sendStatus(401);
      const { allowed } = await auth.api.checkRelation({
        body: { ...permission, tenantId: "acme", id: req.params.id, userId: session.user.id },
      });
      if (!allowed) return res.sendStatus(403);
      next();
    };
  }

  // Stub business handlers so a 204 proves the guard passed.
  const ok: RequestHandler = (_, res) => res.sendStatus(204);
  app.get("/orders/:id", allow(permissions.order.read), ok);
  app.post("/orders/:id/approve", allow(permissions.order.approve), ok);
  app.get("/finance/:id", allow(permissions.finance.read), ok);
  app.post("/finance/:id/pay", allow(permissions.finance.pay), ok);
  app.get("/hr/:id", allow(permissions.hr.read), ok);
  app.post("/hr/:id/hire", allow(permissions.hr.hire), ok);
  return { app, auth };
}
