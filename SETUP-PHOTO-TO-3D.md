# Switching on Photo to 3D, the helper and tokens

Until these settings are added, the site runs in demo mode: Photo to 3D shows a sample model, the helper answers from a built-in guide, and token buying is hidden behind a "not switched on" note. Opening your own STL, OBJ or GLB works fully either way.

## What it costs to run

| Part | Service | Cost to you | Price to customers |
|---|---|---|---|
| Standard photo model | fal.ai, Hunyuan 3D 3.1 Rapid | $0.30 each | 10 tokens |
| Detailed photo model | fal.ai, Tripo H3.1 (detailed geometry + texture) | $0.50 each | 15 tokens |
| Helper message | Anthropic, Claude Opus 5.6 at low effort | about 1 to 2 cents | 20 free a day, then 1 token |
| Sizing, base, stand, colours, slicing | runs on the phone | $0 | free |
| Accounts and token balances | Supabase (free tier is enough to start) | $0 to start | |
| Card payments | Stripe, 2.9% + 30 cents | | 50 tokens $4.99, 150 $12.99, 400 $29.99 |

New accounts get 10 free tokens (one Standard model, $0.30 to you). A failed model refunds its tokens by itself.

## 1. Supabase (accounts and tokens)
1. Create a Supabase project (or use an existing one).
2. SQL editor: paste and run `supabase/migrations/001_bedwright_tokens.sql`.
3. Authentication, URL configuration: Site URL `https://bedwright.vercel.app`. Redirect URLs: `https://bedwright.vercel.app/`, `https://*-coles-projects-9e3181f8.vercel.app/` (previews) and `app.bedwright.ios://auth-callback` (iPhone app).
4. Authentication, Providers: turn on Google (needs a Google Cloud OAuth client). Email sign-in links work with the default email template.

## 2. Vercel environment variables (Project bedwright, Settings, Environment Variables)
| Name | Where to find it |
|---|---|
| `SUPABASE_URL` | Supabase, Project settings, API: Project URL |
| `SUPABASE_ANON_KEY` | Supabase API keys: the publishable (anon) key |
| `SUPABASE_SERVICE_KEY` | Supabase API keys: the secret (service_role) key. Server only |
| `FAL_KEY` | fal.ai dashboard, Keys (add a few dollars of credit first) |
| `ANTHROPIC_API_KEY` | Claude Console, API keys |
| `STRIPE_SECRET_KEY` | Stripe, Developers, API keys (`sk_live_...`) |
| `STRIPE_WEBHOOK_SECRET` | Stripe, Developers, Webhooks: add endpoint `https://bedwright.vercel.app/api/stripe-webhook` with events `checkout.session.completed` and `checkout.session.async_payment_succeeded`, then copy its signing secret |
| `REVENUECAT_WEBHOOK_AUTH` | iPhone app only: any long random text, also pasted into RevenueCat's webhook Authorization field |
| `BEDWRIGHT_OWNER_EMAIL` | Optional private server-only setting: exact verified owner email. Owner does not spend tokens; other accounts unchanged. No provider costs are waived. Do not put the email in source or public config. |
| `BEDWRIGHT_AGENT_MODEL` | Optional. Leave empty for `claude-opus-5-6` |

Redeploy after adding them. `/api/config` then shows which parts are on.

No Stripe products are needed: the checkout page is built from the prices in `api/_lib.mjs`.

## 3. Check
1. Open the site, tap Tokens, sign in with Google. The balance shows 10.
2. Add a photo and make a Standard model. The balance drops to 0, and the model shows in a minute or two.
3. Buy the Starter pack with a real card and refund it in Stripe afterwards, or add a Stripe test key on a preview first.
4. Ask the helper "make it 100 mm tall" with a model open.
