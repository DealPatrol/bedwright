import { createHmac, timingSafeEqual } from 'node:crypto';
import { features, json, fail, rpc, env, PRICING } from './_lib.mjs';

export function verifyStripe(raw, header, secret, nowSec) {
  const parts = Object.fromEntries(String(header || '').split(',').map(kv => { const i = kv.indexOf('='); return [kv.slice(0, i).trim(), kv.slice(i + 1).trim()]; }).filter(p => p[0]));
  const sigs = String(header || '').split(',').filter(kv => kv.trim().startsWith('v1=')).map(kv => kv.trim().slice(3));
  const t = +parts.t;
  if (!t || !sigs.length) return false;
  if (Math.abs((nowSec || Date.now() / 1000) - t) > 300) return false;
  const expected = createHmac('sha256', secret).update(t + '.' + raw).digest('hex');
  return sigs.some(s => s.length === expected.length && timingSafeEqual(Buffer.from(s), Buffer.from(expected)));
}

// Adds tokens after Stripe confirms a paid checkout. Each checkout is credited once.
export async function POST(request) {
  if (!features().pay) return fail(503, 'not_set_up', 'Payments are not switched on.');
  const raw = await request.text();
  if (!verifyStripe(raw, request.headers.get('stripe-signature'), env('STRIPE_WEBHOOK_SECRET'))) return fail(400, 'bad_signature', 'Signature check failed.');
  const event = JSON.parse(raw);
  if (event.type === 'checkout.session.completed' || event.type === 'checkout.session.async_payment_succeeded') {
    const s = event.data.object;
    if (s.payment_status === 'paid') {
      const pack = PRICING.packs.find(p => p.id === (s.metadata && s.metadata.pack));
      const userId = (s.metadata && s.metadata.user_id) || s.client_reference_id;
      if (pack && userId) await rpc('bw_credit', { p_user: userId, p_amount: pack.tokens, p_reason: 'purchase_' + pack.id, p_ref: 'stripe:' + s.id });
    }
  }
  return json({ received: true });
}
