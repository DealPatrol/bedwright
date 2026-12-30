import { features, json, fail, getUser, rpc, table, env } from './_lib.mjs';

const pick = (f) => (f && typeof f === 'object' ? f.url : (typeof f === 'string' ? f : null));
const ext = (u, name) => { const s = String(name || u || '').toLowerCase().split('?')[0]; return s.endsWith('.glb') ? 'glb' : s.endsWith('.obj') ? 'obj' : s.endsWith('.stl') ? 'stl' : null; };

// Turns the 3D service's answer into one model link (OBJ or GLB) and a texture link.
export function normalize(out) {
  const urls = out.model_urls || {};
  const tex = pick(out.texture) || pick(urls.texture);
  if (pick(urls.obj) && tex) return { modelUrl: pick(urls.obj), format: 'obj', textureUrl: tex, thumbnail: pick(out.thumbnail) || pick(out.rendered_image) };
  const f = out.model_glb || out.model_mesh || out.model;
  const u = pick(f) || pick(urls.glb) || pick(urls.obj);
  if (!u) return null;
  return { modelUrl: u, format: ext(u, f && f.file_name) || (f && /obj/.test(f.content_type || '') ? 'obj' : 'glb'), textureUrl: tex, thumbnail: pick(out.thumbnail) || pick(out.rendered_image) };
}

async function failJob(job, message) {
  await table('PATCH', 'bw_jobs?id=eq.' + job.id, { status: 'failed', error: message.slice(0, 300), updated_at: new Date().toISOString() }, 'return=minimal');
  let balance = null;
  if (!job.refunded && job.tokens > 0) {
    balance = await rpc('bw_credit', { p_user: job.user_id, p_amount: job.tokens, p_reason: 'refund', p_ref: 'refund:' + job.id });
    await table('PATCH', 'bw_jobs?id=eq.' + job.id, { refunded: true }, 'return=minimal');
  }
  return json({ status: 'failed', message: message + (job.tokens > 0 ? ' Your ' + job.tokens + ' tokens are back.' : ' No tokens were charged.'), balance });
}

// Checks a photo-to-3D job. When it is done, returns links to the model and its texture.
export async function GET(request) {
  if (!features().ai3d) return fail(503, 'demo', 'Photo to 3D is in demo mode on this site.');
  const user = await getUser(request);
  if (!user) return fail(401, 'sign_in', 'Sign in first.');
  const id = new URL(request.url).searchParams.get('id') || '';
  if (!/^[0-9a-f-]{36}$/.test(id)) return fail(400, 'bad_request', 'Unknown job.');
  const rows = await table('GET', 'bw_jobs?select=*&id=eq.' + id + '&user_id=eq.' + user.id);
  const job = rows && rows[0];
  if (!job) return fail(404, 'not_found', 'Unknown job.');
  if (job.status === 'done') return json({ status: 'done', result: job.result });
  if (job.status === 'failed') return json({ status: 'failed', message: job.error || 'The model could not be made.' });
  const auth = { authorization: 'Key ' + env('FAL_KEY') };
  const s = await fetch(job.status_url, { headers: auth });
  const st = await s.json().catch(() => ({}));
  const age = Date.now() - new Date(job.created_at).getTime();
  if (st.status !== 'COMPLETED') {
    if (age > 20 * 60 * 1000) return failJob(job, 'The 3D service took too long.');
    return json({ status: st.status === 'IN_PROGRESS' ? 'working' : 'queued', position: st.queue_position == null ? null : st.queue_position });
  }
  const r = await fetch(job.response_url, { headers: auth });
  const out = await r.json().catch(() => ({}));
  if (!r.ok || out.error || out.detail) return failJob(job, 'The 3D service could not make a model from this photo.');
  const result = normalize(out);
  if (!result) return failJob(job, 'The 3D service sent back no model.');
  await table('PATCH', 'bw_jobs?id=eq.' + job.id, { status: 'done', result, updated_at: new Date().toISOString() }, 'return=minimal');
  return json({ status: 'done', result });
}
