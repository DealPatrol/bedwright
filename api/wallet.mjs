import { features, json, fail, getUser, rpc, table, hasUnlimitedCredits } from './_lib.mjs';

// Token balance and recent activity for the signed-in person.
export async function GET(request) {
  if (!features().auth) return fail(503, 'not_set_up', 'Accounts are not switched on yet.');
  const user = await getUser(request);
  if (!user) return fail(401, 'sign_in', 'Sign in to see your tokens.');
  const w = await rpc('bw_wallet', { p_user: user.id });
  const rows = await table('GET', 'bw_ledger?select=delta,reason,created_at&user_id=eq.' + user.id + '&order=created_at.desc&limit=20');
  return json({ userId: user.id, tokens: w.tokens, unlimited: hasUnlimitedCredits(user), chatToday: w.chat_today, email: user.email || null, history: rows });
}
