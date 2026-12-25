import { features, fail, getUser, table } from './_lib.mjs';

const ALLOWED = /(^|\.)(fal\.media|fal\.run|fal\.ai)$/;

// Passes a finished model or texture through to the app when the browser cannot fetch it from the 3D service directly.
export async function GET(request) {
  if (!features().ai3d) return fail(503, 'demo', 'Demo mode.');
  const user = await getUser(request);
  if (!user) return fail(401, 'sign_in', 'Sign in first.');
  const sp = new URL(request.url).searchParams;
  const id = sp.get('id') || '';
  const part = sp.get('part') === 'texture' ? 'textureUrl' : 'modelUrl';
  if (!/^[0-9a-f-]{36}$/.test(id)) return fail(400, 'bad_request', 'Unknown job.');
  const rows = await table('GET', 'bw_jobs?select=result,status&id=eq.' + id + '&user_id=eq.' + user.id);
  const job = rows && rows[0];
  const url = job && job.status === 'done' && job.result && job.result[part];
  if (!url) return fail(404, 'not_found', 'No file yet.');
  const host = new URL(url).hostname;
  if (!ALLOWED.test(host)) return fail(400, 'bad_host', 'Unexpected file host.');
  const r = await fetch(url);
  if (!r.ok) return fail(502, 'fetch_failed', 'Could not get the file.');
  return new Response(r.body, { headers: { 'content-type': r.headers.get('content-type') || 'application/octet-stream', 'cache-control': 'private, max-age=3600' } });
}
