import { features, json, fail, getUser, rpc, table, readJson, env, PRICING, hasUnlimitedCredits } from './_lib.mjs';

const IMAGE_RE = /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/;

function falInput(quality, image) {
  if (quality === 'detailed') {
    return { image_url: image, texture: true, pbr: false, texture_quality: 'standard', geometry_quality: 'detailed', orientation: 'default' };
  }
  return { input_image_url: image, enable_pbr: false, enable_geometry: false };
}

// Starts a photo-to-3D job: takes the tokens, sends the photo to the 3D service, returns a job id to poll.
export async function POST(request) {
  if (!features().ai3d) return fail(503, 'demo', 'Photo to 3D is in demo mode on this site.');
  const user = await getUser(request);
  if (!user) return fail(401, 'sign_in', 'Sign in to make a model from your photo.');
  let body;
  try { body = await readJson(request); } catch (e) { return fail(e.status || 400, 'bad_request', e.message); }
  const quality = body.quality === 'detailed' ? 'detailed' : 'standard';
  const image = String(body.image || '');
  if (!IMAGE_RE.test(image)) return fail(400, 'bad_image', 'Send a JPG, PNG or WEBP photo.');
  if (image.length > 8 * 1024 * 1024) return fail(413, 'too_big', 'This photo is too large. Try a smaller one.');
  const price = PRICING.quality[quality];
  const id = crypto.randomUUID();
  const unlimited = hasUnlimitedCredits(user);
  const chargedTokens = unlimited ? 0 : price.tokens;
  let balance = null;
  try {
    if (chargedTokens) balance = await rpc('bw_spend', { p_user: user.id, p_amount: chargedTokens, p_reason: 'photo_model_' + quality, p_ref: 'job:' + id });
  } catch (e) {
    if (e.code === 'not_enough_tokens') return fail(402, 'not_enough_tokens', 'You need ' + price.tokens + ' tokens for this model.');
    throw e;
  }
  const r = await fetch('https://queue.fal.run/' + price.model, {
    method: 'POST',
    headers: { authorization: 'Key ' + env('FAL_KEY'), 'content-type': 'application/json' },
    body: JSON.stringify(falInput(quality, image))
  });
  const q = await r.json().catch(() => ({}));
  if (!r.ok || !q.request_id) {
    if (!chargedTokens) return fail(502, 'service_error', 'The 3D service did not take the photo. No tokens were charged.');
    const back = await rpc('bw_credit', { p_user: user.id, p_amount: chargedTokens, p_reason: 'refund', p_ref: 'refund:' + id });
    return fail(502, 'service_error', 'The 3D service did not take the photo, so your tokens are back (' + back + ').');
  }
  await table('POST', 'bw_jobs', {
    id, user_id: user.id, provider: price.provider, model: price.model, quality, tokens: chargedTokens, status: 'queued',
    fal_request_id: q.request_id, status_url: q.status_url, response_url: q.response_url, name: String(body.name || '').slice(0, 80)
  }, 'return=minimal');
  return json({ job: id, balance, tokens: chargedTokens, unlimited });
}
