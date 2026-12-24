import { features, json, env, PRICING } from './_lib.mjs';

// What the app can do on this deployment, and the public keys it needs to sign people in.
export async function GET() {
  const f = features();
  return json({
    features: f,
    demo: !f.ai3d,
    pricing: PRICING,
    supabaseUrl: f.auth ? env('SUPABASE_URL') : null,
    supabaseAnonKey: f.auth ? env('SUPABASE_ANON_KEY') : null
  }, 200, { 'cache-control': 'public, max-age=60' });
}
