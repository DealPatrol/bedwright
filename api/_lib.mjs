// Shared helpers for Bedwright's server functions (Vercel, Node runtime, Web Request/Response).
// Nothing here runs until the matching environment variables are set; without them the app runs in demo mode.

export const PRICING = {
  quality: {
    standard: { tokens: 10, provider: 'fal', model: 'fal-ai/hunyuan-3d/v3.1/rapid/image-to-3d', costUsd: 0.30 },
    detailed: { tokens: 15, provider: 'fal', model: 'tripo3d/h3.1/image-to-3d', costUsd: 0.50 }
  },
  welcomeTokens: 10,
  freeChatPerDay: 20,
  chatTokens: 1,
  packs: [
    { id: 'starter', tokens: 50, cents: 499, label: 'Starter' },
    { id: 'maker', tokens: 150, cents: 1299, label: 'Maker' },
    { id: 'studio', tokens: 400, cents: 2999, label: 'Studio' }
  ]
};

export const env = (k) => (typeof process !== 'undefined' && process.env && process.env[k]) || '';

export function features() {
  const auth = !!(env('SUPABASE_URL') && env('SUPABASE_ANON_KEY') && env('SUPABASE_SERVICE_KEY'));
  return {
    auth,
    ai3d: auth && !!env('FAL_KEY'),
    agent: !!env('ANTHROPIC_API_KEY'),
    pay: auth && !!env('STRIPE_SECRET_KEY') && !!env('STRIPE_WEBHOOK_SECRET'),
    appStorePay: auth && !!env('REVENUECAT_WEBHOOK_AUTH')
  };
}

export function json(data, status = 200, extra = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...extra }
  });
}

export function fail(status, code, message) {
  return json({ error: code, message }, status);
}

function sbHeaders(key, extra = {}) {
  const h = { apikey: key, 'content-type': 'application/json', ...extra };
  // Legacy service_role keys are JWTs and go in Authorization too; new sb_secret_ keys only in apikey.
  if (/^eyJ/.test(key)) h.authorization = 'Bearer ' + key;
  return h;
}

// Signed-in user from the Authorization header (a Supabase access token), or null.
export async function getUser(request) {
  const auth = request.headers.get('authorization') || '';
  const token = auth.replace(/^Bearer\s+/i, '').trim();
  if (!token || !env('SUPABASE_URL')) return null;
  const r = await fetch(env('SUPABASE_URL') + '/auth/v1/user', {
    headers: { apikey: env('SUPABASE_ANON_KEY'), authorization: 'Bearer ' + token }
  });
  if (!r.ok) return null;
  const u = await r.json();
  return u && u.id ? u : null;
}

// Owner entitlement is server-only and only follows a verified Supabase identity.
export function hasUnlimitedCredits(user) {
  const owner = env('BEDWRIGHT_OWNER_EMAIL').trim().toLowerCase();
  return !!(owner && user && user.id && user.is_anonymous !== true
    && typeof user.email === 'string' && user.email.trim().toLowerCase() === owner
    && typeof user.email_confirmed_at === 'string' && Number.isFinite(Date.parse(user.email_confirmed_at)));
}

// Call one of the bw_* database functions with the service key.
export async function rpc(fn, args) {
  const r = await fetch(env('SUPABASE_URL') + '/rest/v1/rpc/' + fn, {
    method: 'POST',
    headers: sbHeaders(env('SUPABASE_SERVICE_KEY')),
    body: JSON.stringify(args)
  });
  const text = await r.text();
  let body = null;
  try { body = text ? JSON.parse(text) : null; } catch (_) { body = text; }
  if (!r.ok) {
    const msg = (body && (body.message || body.hint)) || ('Database error ' + r.status);
    const err = new Error(msg);
    err.code = /not_enough_tokens/.test(msg) ? 'not_enough_tokens' : 'db_error';
    throw err;
  }
  return body;
}

export async function table(method, path, body, prefer) {
  const r = await fetch(env('SUPABASE_URL') + '/rest/v1/' + path, {
    method,
    headers: sbHeaders(env('SUPABASE_SERVICE_KEY'), prefer ? { prefer } : {}),
    body: body ? JSON.stringify(body) : undefined
  });
  const text = await r.text();
  if (!r.ok) throw new Error('Database error ' + r.status + ': ' + text.slice(0, 200));
  return text ? JSON.parse(text) : null;
}

export async function deleteAuthUser(id) {
  const r = await fetch(env('SUPABASE_URL') + '/auth/v1/admin/users/' + encodeURIComponent(id), {
    method: 'DELETE',
    headers: sbHeaders(env('SUPABASE_SERVICE_KEY'), { authorization: 'Bearer ' + env('SUPABASE_SERVICE_KEY') })
  });
  if (!r.ok) throw new Error('Could not delete the account (' + r.status + ').');
}

export function siteUrl(request) {
  const configured = env('PUBLIC_SITE_URL');
  if (configured) return configured.replace(/\/+$/, '');
  const u = new URL(request.url);
  return u.origin;
}

export async function readJson(request, maxBytes = 9 * 1024 * 1024) {
  const len = +(request.headers.get('content-length') || 0);
  if (len > maxBytes) { const e = new Error('Request is too large.'); e.status = 413; throw e; }
  const text = await request.text();
  if (text.length > maxBytes) { const e = new Error('Request is too large.'); e.status = 413; throw e; }
  try { return text ? JSON.parse(text) : {}; } catch (_) { const e = new Error('Request is not valid JSON.'); e.status = 400; throw e; }
}
