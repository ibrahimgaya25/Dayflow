import webpush from "npm:web-push@3.6.7";

const origin = "https://ibrahimgaya25.github.io";
const url = Deno.env.get("SUPABASE_URL");
const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
const headers = { "Access-Control-Allow-Origin": origin, "Content-Type": "application/json" };
const reply = (data: object, status = 200) => Response.json(data, { status, headers });

type Subscription = { endpoint: string; keys: { p256dh: string; auth: string } };
type Job = { device_id: string; due_at: string; subscription: Subscription; kind: string; task_count: number | null };

function readSubscription(value: unknown): Subscription | null {
  if (!value || typeof value !== "object") return null;
  const { endpoint, keys } = value as Partial<Subscription>;
  if (typeof endpoint !== "string" || endpoint.length > 2048 ||
      typeof keys?.p256dh !== "string" || !/^B[A-Za-z0-9_-]{86}$/.test(keys.p256dh) ||
      typeof keys.auth !== "string" || !/^[A-Za-z0-9_-]{22}$/.test(keys.auth)) return null;
  try {
    const parsed = new URL(endpoint);
    if (parsed.protocol !== "https:" || !parsed.hostname.endsWith(".push.apple.com") ||
        parsed.port || parsed.username || parsed.password || parsed.hash || parsed.pathname === "/") return null;
    return { endpoint, keys: { p256dh: keys.p256dh, auth: keys.auth } };
  } catch {
    return null;
  }
}

async function db(path: string, method: string, body?: unknown) {
  const result = await fetch(`${url}/rest/v1/${path}`, {
    method,
    headers: { apikey: serviceKey, Authorization: `Bearer ${serviceKey}`, "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(8000),
  });
  if (!result.ok) throw new Error(`Database request failed (${result.status})`);
  return result;
}

async function dispatch(publicKey: string, privateKey: string) {
  const jobs: Job[] = await (await db("rpc/dayflow_claim_schedule", "POST", {})).json();
  const send = async ({ device_id, due_at, subscription, kind, task_count }: Job) => {
    const valid = readSubscription(subscription);
    if (!valid) return;
    const query = new URLSearchParams({ device_id: `eq.${device_id}`, due_at: `eq.${due_at}`, kind: `eq.${kind}` });
    const due = new Date(due_at).toISOString();
    const push = webpush.generateRequestDetails(valid, JSON.stringify({ due, kind, count: task_count }), {
      vapidDetails: { subject: origin + "/Dayflow/", publicKey, privateKey },
      TTL: 300,
    });
    const result = await fetch(push.endpoint, {
      method: push.method, headers: push.headers,
      body: push.body ? new Uint8Array(push.body) : undefined,
      redirect: "error", signal: AbortSignal.timeout(7000),
    });
    if (result.status === 404 || result.status === 410) {
      await db("dayflow_push_devices?" + new URLSearchParams({ device_id: `eq.${device_id}`, "subscription->>endpoint": `eq.${valid.endpoint}` }), "DELETE");
    } else if (result.ok) {
      await db("dayflow_push_jobs?" + query, "PATCH", { sent_at: new Date().toISOString() });
    } else {
      console.warn("Push service returned", result.status);
    }
    await result.body?.cancel();
  };
  // A failed send keeps its short lease and can be retried by a later cron run.
  const outcomes = await Promise.allSettled(jobs.map(send));
  for (const outcome of outcomes) if (outcome.status === "rejected") console.warn("DayFlow reminder delivery needs retry");
  const cutoff = new Date(Date.now() - 86400000).toISOString();
  await db("dayflow_push_jobs?" + new URLSearchParams({ due_at: `lt.${cutoff}` }), "DELETE");
  const inactive = new Date(Date.now() - 367 * 86400000).toISOString();
  await db("dayflow_push_devices?" + new URLSearchParams({ updated_at: `lt.${inactive}` }), "DELETE");
  return reply({ claimed: jobs.length });
}

Deno.serve(async request => {
  const route = new URL(request.url).pathname.split("/").pop();
  if (route === "dispatch") {
    if (request.method !== "POST" || !/^[a-f0-9]{64}$/.test(request.headers.get("X-DayFlow-Cron") ?? "")) {
      return reply({ error: "Unauthorized" }, 401);
    }
  } else {
    if (request.headers.get("Origin") !== origin) return reply({ error: "Forbidden" }, 403);
    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: {
      ...headers, "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type, Authorization",
    } });
  }
  if (!url || !serviceKey) return reply({ error: "Push is unavailable" }, 503);
  try {
    if (route === "dispatch" || (route === "config" && request.method === "GET")) {
      const config = await (await db("rpc/dayflow_push_config", "POST", {})).json();
      if (!config?.dayflow_vapid_public || !config.dayflow_vapid_private) return reply({ error: "Push is unavailable" }, 503);
      if (route === "config") return reply({ publicKey: config.dayflow_vapid_public });
      if (request.headers.get("X-DayFlow-Cron") !== config.dayflow_cron_secret) return reply({ error: "Unauthorized" }, 401);
      return await dispatch(config.dayflow_vapid_public, config.dayflow_vapid_private);
    }
    if ((route !== "sync" && route !== "test") || request.method !== "POST") return reply({ error: "Not found" }, 404);
    const token = request.headers.get("Authorization")?.match(/^Bearer ([a-f0-9]{64})$/)?.[1];
    if (!token) return reply({ error: "Unauthorized" }, 401);
    const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token));
    const device = Array.from(new Uint8Array(hash), byte => byte.toString(16).padStart(2, "0")).join("");
    if (route === "test") {
      const queued = await (await db("rpc/dayflow_queue_test", "POST", { p_device: device })).json();
      return queued ? reply({ queued }, 202) : reply({ error: "Enable reminders or wait two minutes before testing again." }, 429);
    }
    const length = Number(request.headers.get("Content-Length"));
    if (length > 32768) return reply({ error: "Request too large" }, 413);
    const raw = await request.text();
    if (raw.length > 32768) return reply({ error: "Request too large" }, 413);
    let input;
    try { input = JSON.parse(raw); } catch { return reply({ error: "Invalid JSON" }, 400); }
    if (!input || typeof input !== "object") return reply({ error: "Invalid request" }, 400);
    if (input.enabled === false) {
      await db("rpc/dayflow_sync_schedule", "POST", { p_device: device, p_subscription: null, p_due: [], p_summary: [] });
      return reply({ ok: true });
    }
    const subscription = readSubscription(input.subscription);
    if (!subscription || !Array.isArray(input.due) || input.due.length > 500) {
      return reply({ error: "Invalid subscription or schedule" }, 400);
    }
    const now = Date.now();
    const due = [];
    for (const value of input.due) {
      if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value)) {
        return reply({ error: "Invalid reminder time" }, 400);
      }
      const timestamp = Date.parse(value);
      if (!Number.isFinite(timestamp)) return reply({ error: "Invalid reminder time" }, 400);
      if (timestamp >= now - 600000 && timestamp <= now + 366 * 86400000) due.push(value);
    }
    const summary = input.summary ?? [];
    if (!Array.isArray(summary) || summary.length > 32 || summary.some(entry =>
      !entry || typeof entry.due !== "string" || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(entry.due) ||
      !Number.isFinite(Date.parse(entry.due)) || !Number.isInteger(entry.count) || entry.count < 0 || entry.count > 10000
    )) return reply({ error: "Invalid summary schedule" }, 400);
    const summaries = new Map<string, {due: string; count: number}>();
    for (const { due, count } of summary) {
      const at = Date.parse(due);
      if (at >= now - 600000 && at <= now + 32 * 86400000) summaries.set(due, { due, count });
    }
    await db("rpc/dayflow_sync_schedule", "POST", {
      p_device: device, p_subscription: subscription, p_due: due, p_summary: [...summaries.values()],
    });
    return reply({ ok: true });
  } catch {
    console.error("DayFlow reminders request failed");
    return reply({ error: "Reminders temporarily unavailable" }, 503);
  }
});
