import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:http";
import test from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { company, policy } from "../example/app.ts";

test("company permissions over HTTP", async t => {
  const db = new PGlite();
  const server = createServer().listen(0, "127.0.0.1");
  t.after(async () => {
    await server[Symbol.asyncDispose]();
    await db.close();
  });
  await once(server, "listening");
  const address = server.address();
  assert(address && typeof address !== "string");
  const url = `http://127.0.0.1:${address.port}`;
  const { app, auth } = await company(url, db);
  server.on("request", app);
  const { grantRelation, revokeRelation } = auth.api;

  function signIn(email: string, password: string) {
    return fetch(url + "/api/auth/sign-in/email", {
      method: "POST",
      headers: { "content-type": "application/json", origin: url },
      body: JSON.stringify({ email, password }),
    });
  }

  async function employee(name: string) {
    const email = name + "@company.test";
    const password = crypto.randomUUID();
    const { user } = await auth.api.signUpEmail({ body: { name, email, password } });
    const res = await signIn(email, password);
    assert.equal(res.status, 200, await res.text());
    const cookie = res.headers.getSetCookie().map(c => c.split(";")[0]).join("; ");
    assert(cookie);
    return { name, id: user.id, cookie };
  }

  const salesLead = await employee("Sam");
  const seller = await employee("Ella");
  const cfo = await employee("Cam");
  const analyst = await employee("Ari");
  const hr = await employee("Jo");
  const intern = await employee("Max");

  const { roles } = policy;
  const tenantId = "acme";
  const sales = { ...roles.team.member, id: "sales" } as const;
  await grantRelation({ body: { tenantId, ...sales, subject: salesLead.id } });
  await grantRelation({ body: { tenantId, ...sales, subject: seller.id } });
  for (const id of ["A", "B"]) {
    await grantRelation({ body: { tenantId, ...roles.order.seller, id, subject: sales } });
    await grantRelation({ body: { tenantId, ...roles.order.admin, id, subject: salesLead.id } });
  }
  await grantRelation({ body: { tenantId, ...roles.order.admin, id: "A", subject: seller.id } });
  await grantRelation({ body: { tenantId, ...roles.finance.admin, id: "hq", subject: cfo.id } });
  await grantRelation({ body: { tenantId, ...roles.finance.analyst, id: "hq", subject: analyst.id } });
  await grantRelation({ body: { tenantId, ...roles.hr.manager, id: "hq", subject: hr.id } });

  async function status(cookie: string, method: string, path: string) {
    const response = await fetch(url + path, { method, headers: { cookie, origin: url } });
    await response.text();
    return response.status;
  }

  const employees = [salesLead, seller, cfo, analyst, hr, intern];
  const routes: [string, string, typeof employees][] = [
    ["GET", "/orders/A", [salesLead, seller]],
    ["POST", "/orders/A/approve", [salesLead, seller]],
    ["GET", "/orders/B", [salesLead, seller]],
    ["POST", "/orders/B/approve", [salesLead]],
    ["GET", "/finance/hq", [cfo, analyst]],
    ["POST", "/finance/hq/pay", [cfo]],
    ["GET", "/hr/hq", [hr]],
    ["POST", "/hr/hq/hire", [hr]],
  ];
  for (const [method, path, permitted] of routes) {
    for (const person of employees) {
      const expected = permitted.includes(person) ? 204 : 403;
      assert.equal(await status(person.cookie, method, path), expected, `${person.name} ${method} ${path}`);
    }
  }

  const failed = await signIn("Cam@company.test", "wrong-password");
  assert.equal(failed.status, 401);
  assert.equal(failed.headers.getSetCookie().length, 0);
  assert.equal(await status("", "GET", "/orders/A"), 401);
  assert.equal(await status(intern.cookie, "POST", "/finance/hq/pay?userId=" + cfo.id), 403);
  assert.equal(await status(cfo.cookie, "GET", "/finance/branch"), 403);
  await revokeRelation({ body: { tenantId, ...sales, subject: seller.id } });
  assert.equal(await status(seller.cookie, "GET", "/orders/B"), 403);
  assert.equal(await status(seller.cookie, "POST", "/orders/A/approve"), 204);
  assert.equal(await status(cfo.cookie, "POST", "/api/auth/sign-out"), 200);
  assert.equal(await status(cfo.cookie, "GET", "/finance/hq"), 401);
});
