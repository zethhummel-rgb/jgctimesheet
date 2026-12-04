const { expect, test } = require("@playwright/test");
const { readFileSync } = require("node:fs");
const { join } = require("node:path");
const { stripTypeScriptTypes } = require("node:module");
const vm = require("node:vm");

const folder = join(__dirname, "..", "supabase", "functions");
const moduleBody = (name) => readFileSync(join(folder, name), "utf8")
  .replace(/^import .*;\r?$/gm, "")
  .replace(/^export (?=async function)/gm, "");
const compiled = stripTypeScriptTypes([
  moduleBody("_shared/worker-auth.ts"),
  moduleBody("send-digital-po-email/index.ts")
].join("\n"));

const selected = "00000000-0000-4000-8000-000000000125";
const other = "00000000-0000-4000-8000-000000000126";
const scheduledToken = "a".repeat(64);

function fixture({ ready = [other, selected], prepareError, providerFails = false } = {}) {
  const calls = [];
  const mailed = [];
  const pending = new Set(ready);
  let handler;
  const env = { SUPABASE_URL: "https://portal.test", SUPABASE_SERVICE_ROLE_KEY: "test-worker", SUPABASE_ANON_KEY: "test-public", PO_TO_EMAIL: "acct@example.test" };
  const db = {
    auth: { getUser: async (token) => ({
      data: { user: ["admin", "staff"].includes(token) ? { id: token } : null },
      error: null
    }) },
    from: (table) => ({
      select: () => ({ eq: (_, filter) => ({
        single: async () => {
          if (table === "profiles") {
            return { data: { role: filter === "admin" ? "admin" : "worker", account_status: "approved" } };
          }
          if (table === "digital_po_email_outbox") return { data: { idempotency_key: filter } };
          if (table === "digital_purchase_orders") return { data: { id: filter, po_number: filter === selected ? 31001 : 31002 } };
          throw new Error("Unexpected table " + table);
        },
        order: async () => ({ data: [] })
      }) })
    }),
    rpc: async (name, args) => {
      calls.push({ name, args });
      if (name === "jgc_validate_worker_token") return { data: args.p_token === scheduledToken };
      if (name === "digital_po_claim_email_jobs") {
        const eligible = [...pending].filter((id) => !args.p_po_id || args.p_po_id === id).slice(0, args.p_limit);
        for (const id of eligible) pending.delete(id);
        return { data: eligible.map((id) => ({ outbox_id: id, po_id: id, lock_token: "simulated", action: "send" })) };
      }
      return { data: true };
    }
  };
  const server = {
    Deno: {
      env: { get: (key) => env[key] },
      serve: (callback) => { handler = callback; }
    },
    createClient: (_, key, options) => {
      if (key === env.SUPABASE_SERVICE_ROLE_KEY) return db;
      return {
        rpc: async (name, args) => {
          calls.push({ name, args, authorization: options.global.headers.Authorization });
          if (prepareError) return { error: { message: prepareError } };
          pending.add(args.p_po_id);
          return { data: true };
        }
      };
    },
    fetch: async (_url, options) => {
      const email = JSON.parse(options.body);
      mailed.push(email.idempotencyKey);
      return new Response(null, { status: providerFails ? 503 : 200 });
    },
    console,
    Response
  };
  vm.runInNewContext(compiled, server);
  const request = (body, headers) => handler(new Request("https://example.test/functions/v1/send-digital-po-email", {
    method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body)
  }));
  return { request, calls, mailed, pending };
}

test("Early Send uses the admin session and only emails the selected purchase order", async () => {
  const { request, calls, mailed, pending } = fixture({ ready: [other] });
  const response = await request({ action: "admin_submit_early", po_id: selected }, { authorization: "Bearer admin" });
  expect(response.status).toBe(200);
  expect(await response.json()).toMatchObject({ success: true, claimed: 1 });
  expect(calls.slice(0, 2)).toEqual([
    { name: "digital_po_admin_submit_early", args: { p_po_id: selected }, authorization: "Bearer admin" },
    { name: "digital_po_claim_email_jobs", args: { p_limit: 1, p_po_id: selected } }
  ]);
  expect(mailed).toEqual([selected]);
  expect([...pending]).toEqual([other]);
});

test("invalid and non-admin immediate requests cannot prepare or claim email jobs", async () => {
  const { request, calls, mailed } = fixture();
  const staff = await request({ action: "admin_submit_early", po_id: selected }, { authorization: "Bearer staff" });
  const anonymous = await request({ action: "admin_retry", po_id: selected });
  const invalid = await request({ action: "admin_submit_early", po_id: "invalid" }, { authorization: "Bearer admin" });
  const untrustedWorker = await request({ action: "worker" }, { authorization: "Bearer admin" });
  expect([staff.status, anonymous.status, invalid.status, untrustedWorker.status]).toEqual([403, 403, 400, 403]);
  expect(calls).toEqual([]);
  expect(mailed).toEqual([]);
});

test("the legacy admin button and retry only process their selected PO", async () => {
  const old = fixture();
  const response = await old.request({ source: "admin_submit_early", po_id: selected }, { authorization: "Bearer admin" });
  expect(response.status).toBe(200);
  expect(old.calls[0]).toEqual({ name: "digital_po_claim_email_jobs", args: { p_limit: 1, p_po_id: selected } });
  expect(old.mailed).toEqual([selected]);
  expect([...old.pending]).toEqual([other]);

  const retry = fixture({ ready: [other] });
  const retried = await retry.request({ action: "admin_retry", po_id: selected }, { authorization: "Bearer admin" });
  expect(retried.status).toBe(200);
  expect(retry.calls[0]).toEqual({ name: "digital_po_admin_retry_email", args: { p_po_id: selected }, authorization: "Bearer admin" });
  expect(retry.mailed).toEqual([selected]);
});

test("the trusted batch worker keeps the shared queue and reports failed deliveries", async () => {
  const { request, calls, mailed } = fixture({ providerFails: true });
  const response = await request({ action: "worker" }, { "x-jgc-worker-token": scheduledToken });
  expect(response.status).toBe(207);
  expect(await response.json()).toMatchObject({ success: false, claimed: 2 });
  expect(calls[1]).toEqual({ name: "digital_po_claim_email_jobs", args: { p_limit: 5 } });
  expect(calls.filter((call) => call.name === "digital_po_fail_email_job")).toHaveLength(2);
  expect(mailed).toEqual([other, selected]);
});

test("a PO that cannot be queued early returns the reason and never claims an email", async () => {
  const { request, calls, mailed } = fixture({ prepareError: "Only a pending submitted purchase order can be sent early." });
  const response = await request({ action: "admin_submit_early", po_id: selected }, { authorization: "Bearer admin" });
  expect(response.status).toBe(409);
  expect(await response.json()).toMatchObject({ error: "Only a pending submitted purchase order can be sent early." });
  expect(calls).toHaveLength(1);
  expect(mailed).toEqual([]);
});
