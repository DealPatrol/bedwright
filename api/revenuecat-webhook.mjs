import { features, json, fail, rpc, env } from './_lib.mjs';

// In the iPhone app, tokens are bought with Apple in-app purchase through RevenueCat.
// RevenueCat calls this after each purchase; product ids match the App Store Connect consumables.
export const APPLE_PRODUCTS = { bedwright_tokens_50: 50, bedwright_tokens_150: 150, bedwright_tokens_400: 400 };

export async function POST(request) {
  if (!features().appStorePay) return fail(503, 'not_set_up', 'App Store purchases are not switched on.');
  if ((request.headers.get('authorization') || '') !== env('REVENUECAT_WEBHOOK_AUTH')) return fail(401, 'unauthorized', 'Wrong webhook key.');
  const body = await request.json().catch(() => ({}));
  const e = body.event || {};
  const sandboxOk = e.environment !== 'SANDBOX' || env('REVENUECAT_ALLOW_SANDBOX') === '1';
  if (e.type === 'NON_RENEWING_PURCHASE' && sandboxOk) {
    const tokens = APPLE_PRODUCTS[e.product_id];
    const userId = e.app_user_id;
    if (tokens && /^[0-9a-f-]{36}$/.test(userId || '')) {
      await rpc('bw_credit', { p_user: userId, p_amount: tokens, p_reason: 'apple_' + e.product_id, p_ref: 'rc:' + (e.transaction_id || e.id) });
    }
  }
  return json({ received: true });
}
