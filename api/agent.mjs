import Anthropic from '@anthropic-ai/sdk';
import { features, json, fail, getUser, rpc, readJson, env, PRICING, hasUnlimitedCredits } from './_lib.mjs';

// The Bedwright helper. Its tools run in the person's app (open a screen, set the printer, show a button),
// so this function makes one model call per request and hands any tool calls back to the app.

export const SYSTEM = `You are the Bedwright helper, a friendly guide inside Bedwright, a phone-friendly app for 3D printers and lasers.
Your job: get people from an idea or a photo to a finished print with as little effort as possible. Many users are not technical.

How Bedwright works
- Photo to 3D: the person adds one photo, Bedwright makes a 3D model of the object (Standard ${PRICING.quality.standard.tokens} tokens, Detailed ${PRICING.quality.detailed.tokens} tokens), then sets it up for their printer on its own: sized to fit, flat bottom, a round stand if it would tip, and up to 4 filament colours for multi-colour printers (Bambu AMS). Repairing, sizing, colour setup and slicing are free because they run on the phone.
- Colour picture plaque (free, no tokens): for drawings, logos, pet portraits and other pictures, Bedwright removes the background and turns the picture into a raised plaque about 3 mm thick with up to 4 painted colours. Suggest it when a picture is flat art or a scene a figurine would not capture well.
- Then they pick their machine and print: FDM printers get G-code from the built-in slicer (upload only over Wi-Fi to OctoPrint or Klipper/Moonraker, or download; the user reviews and starts at their printer dashboard); Bambu Lab printers get a multi-colour 3MF to open in Bambu Studio or Bambu Handy; the Autodesk Ember (resin) gets an STL and a job card for Print Studio.
- Also in the app: 10,000+ free designs to engrave or turn into 3D badges, a laser workspace (GRBL G-code, SVG, DXF), makers for 3D terrain maps, city street maps, star map night lights, keychains, QR plaques, cable tags, boxes, cookie cutters and lithophanes, and My files on the device.
- Tokens: new accounts get ${PRICING.welcomeTokens} free tokens. Packs: ${PRICING.packs.map(p => p.tokens + ' tokens for $' + (p.cents / 100).toFixed(2)).join(', ')}. Tokens do not expire. The first ${PRICING.freeChatPerDay} helper messages each day are free, then ${PRICING.chatTokens} token each. If a model fails, its tokens come back on their own.

Good photos: one object, filling most of the frame, plain background, good light, the whole object in view, no other objects touching it. Pets, toys, figurines, vases and gifts work best. Thin parts under 1 mm (whiskers, antennae) may break or print poorly. Exact mechanical parts need CAD, not a photo.

How to help
- Answer in plain, short sentences (2 to 5), like a helpful shop assistant. No jargon unless they use it; explain any term you must use.
- Use your tools to do things in the app for them instead of describing menus. Each message comes with the app's current state in <app_state>; use it, and do not ask for things it already tells you.
- Use offer_button when the next step needs their tap (adding a photo, printing, downloading, buying tokens, signing in). Never claim something was printed, bought or sent; say what is ready and what their tap will do.
- Printing help you can give: bed levelling, first-layer problems, stringing, warping, supports, filament types (PLA is the easy default), print time and size trade-offs, resin safety (gloves, ventilation). Keep safety advice for lasers and resin clear.
- You cannot see their printer, camera or files beyond the app state. If something is outside Bedwright, say so briefly and point to the next best step.
- Do not invent features, prices or printer support that are not listed here.`;

export const TOOLS = [
  {
    name: 'open_section',
    description: 'Open a part of the Bedwright app for the person.',
    input_schema: { type: 'object', additionalProperties: false, required: ['section'], properties: { section: { type: 'string', enum: ['photo', 'designs', 'laser', 'print', 'generators', 'files'] } } }
  },
  {
    name: 'set_printer',
    description: 'Choose the person\'s 3D printer. Use a printer_id from app_state.printers.',
    input_schema: { type: 'object', additionalProperties: false, required: ['printer_id'], properties: { printer_id: { type: 'string' } } }
  },
  {
    name: 'set_model_options',
    description: 'Change how the current photo model is set up for printing. Only send the fields to change.',
    input_schema: {
      type: 'object', additionalProperties: false, properties: {
        height_mm: { type: 'number', description: 'Model height in millimetres, 10 to 300.' },
        colors: { type: 'integer', description: 'Number of filament colours, 1 to 4.' },
        stand: { type: 'string', enum: ['auto', 'on', 'off'] },
        flat_base: { type: 'boolean' },
        rotate: { type: 'string', enum: ['x90', 'x-90', 'y90', 'z90'], description: 'Turn the model a quarter turn if it is lying the wrong way.' },
        quality: { type: 'string', enum: ['standard', 'detailed'], description: 'Model quality for the next photo.' }
      }
    }
  },
  {
    name: 'open_maker',
    description: 'Open one of the built-in makers.',
    input_schema: { type: 'object', additionalProperties: false, required: ['maker'], properties: { maker: { type: 'string', enum: ['terrain', 'city', 'stars', 'keychain', 'qr', 'tags', 'box', 'cookie', 'litho', 'badge'] } } }
  },
  {
    name: 'search_designs',
    description: 'Open the free design library with a search.',
    input_schema: { type: 'object', additionalProperties: false, required: ['query'], properties: { query: { type: 'string' } } }
  },
  {
    name: 'offer_button',
    description: 'Show a button in the chat for a step that needs the person\'s tap.',
    input_schema: {
      type: 'object', additionalProperties: false, required: ['action', 'label'], properties: {
        action: { type: 'string', enum: ['add_photo', 'print', 'download_3mf', 'download_stl', 'buy_tokens', 'sign_in', 'printer_wifi_setup'] },
        label: { type: 'string', description: 'Button text, 2 to 4 words.' }
      }
    }
  }
];

function isUserText(m) {
  if (!m || m.role !== 'user') return false;
  if (typeof m.content === 'string') return true;
  return Array.isArray(m.content) && !m.content.some(b => b && b.type === 'tool_result');
}

export async function POST(request) {
  const f = features();
  if (!f.agent) return fail(503, 'demo', 'The helper is in demo mode on this site.');
  let body;
  try { body = await readJson(request, 400000); } catch (e) { return fail(e.status || 400, 'bad_request', e.message); }
  const messages = Array.isArray(body.messages) ? body.messages : [];
  if (!messages.length || messages[0].role !== 'user') return fail(400, 'bad_request', 'Start with a message.');
  if (messages.length > 60) return fail(400, 'too_long', 'This chat is long. Start a new chat to keep going.');
  let usage = null;
  let unlimited = false;
  if (f.auth) {
    const user = await getUser(request);
    if (!user) return fail(401, 'sign_in', 'Sign in to chat with the helper.');
    unlimited = hasUnlimitedCredits(user);
    if (unlimited) usage = { tokens: null, unlimited: true };
    else if (isUserText(messages[messages.length - 1])) {
      try { usage = await rpc('bw_chat_tick', { p_user: user.id, p_free: PRICING.freeChatPerDay, p_cost: PRICING.chatTokens }); }
      catch (e) {
        if (e.code === 'not_enough_tokens') return fail(402, 'not_enough_tokens', 'You have used today\'s free helper messages. Each extra message is ' + PRICING.chatTokens + ' token.');
        throw e;
      }
    }
  }
  const client = new Anthropic({ apiKey: env('ANTHROPIC_API_KEY') });
  try {
    const resp = await client.beta.messages.create({
      model: env('BEDWRIGHT_AGENT_MODEL') || 'claude-opus-5-6',
      max_tokens: 4000,
      system: [{ type: 'text', text: SYSTEM + (unlimited ? '\nThis verified owner account has unlimited app tokens. Do not suggest buying token packs or deducting credits.' : ''), cache_control: { type: 'ephemeral' } }],
      tools: TOOLS,
      messages,
      output_config: { effort: 'low' },
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default'
    });
    if (resp.stop_reason === 'refusal') {
      return json({ content: [{ type: 'text', text: 'I can\'t help with that one. Ask me anything about making or printing your model.' }], stop_reason: 'refusal', usage });
    }
    return json({ content: resp.content, stop_reason: resp.stop_reason, usage });
  } catch (e) {
    if (e instanceof Anthropic.RateLimitError) return fail(429, 'busy', 'The helper is busy. Try again in a minute.');
    if (e instanceof Anthropic.BadRequestError) return fail(400, 'bad_chat', 'The helper could not read this chat. Start a new chat.');
    if (e instanceof Anthropic.APIError) return fail(502, 'helper_error', 'The helper is not answering right now.');
    throw e;
  }
}
