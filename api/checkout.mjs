import { features, json, fail, getUser, readJson, env, siteUrl, PRICING, hasUnlimitedCredits } from './_lib.mjs';

// Opens a Stripe Checkout page for a token pack. Prices live here, so no Stripe products are needed.
export async function POST(request) {
  if (!features().pay) return fail(503, 'not_set_up', 'Buying tokens is not switched on yet.');
  const user = await getUser(request);
  if (!user) return fail(401, 'sign_in', 'Sign in to buy tokens.');
  if (hasUnlimitedCredits(user)) return fail(409, 'unlimited_credits', 'Your owner account has unlimited tokens. No pack is needed.');
  let body;
  try { body = await readJson(request, 10000); } catch (e) { return fail(400, 'bad_request', e.message); }
  const pack = PRICING.packs.find(p => p.id === body.pack);
  if (!pack) return fail(400, 'bad_pack', 'Unknown token pack.');
  const base = siteUrl(request);
  const f = new URLSearchParams();
  f.set('mode', 'payment');
  f.set('line_items[0][quantity]', '1');
  f.set('line_items[0][price_data][currency]', 'usd');
  f.set('line_items[0][price_data][unit_amount]', String(pack.cents));
  f.set('line_items[0][price_data][product_data][name]', 'Bedwright tokens: ' + pack.label + ' (' + pack.tokens + ')');
  f.set('line_items[0][price_data][product_data][description]', pack.tokens + ' tokens for photo-to-3D models and the print helper. Tokens do not expire.');
  f.set('client_reference_id', user.id);
  f.set('metadata[user_id]', user.id);
  f.set('metadata[pack]', pack.id);
  f.set('payment_intent_data[metadata][user_id]', user.id);
  f.set('payment_intent_data[metadata][pack]', pack.id);
  if (user.email) f.set('customer_email', user.email);
  f.set('success_url', base + '/?paid=' + pack.id + '#photo');
  f.set('cancel_url', base + '/#photo');
  const r = await fetch('https://api.stripe.com/v1/checkout/sessions', {
    method: 'POST',
    headers: { authorization: 'Bearer ' + env('STRIPE_SECRET_KEY'), 'content-type': 'application/x-www-form-urlencoded' },
    body: f.toString()
  });
  const s = await r.json();
  if (!r.ok || !s.url) return fail(502, 'stripe_error', (s.error && s.error.message) || 'Stripe did not open a checkout page.');
  return json({ url: s.url });
}
