// Skinzy — Claude-välityspalvelin
// Malli ja token-raja lukitaan palvelimella, ja pyynnöt hyväksytään vain Skinzyn omasta osoitteesta,
// jottei kukaan muu voi käyttää API-avainta.

// Mallin voi vaihtaa Netlifyn ympäristömuuttujalla SKINZY_MODEL.
// Jos malli ei ole tilillä käytettävissä, kokeillaan seuraavaa listalta.
const MODELS = [process.env.SKINZY_MODEL, 'claude-sonnet-5-5', 'claude-sonnet-4-5', 'claude-haiku-4-5'].filter(Boolean);
const MAX_TOKENS = 1000;
const MAX_BODY_BYTES = 5 * 1024 * 1024; // kuva pienennetään selaimessa ennen lähetystä
const ALLOWED_ORIGINS = [
  /^https:\/\/skinzy\.netlify\.app$/,
  /^https:\/\/[a-z0-9-]+--skinzy\.netlify\.app$/, // Netlifyn esikatselut
  /^http:\/\/localhost(:\d+)?$/
];

function header(event, name) {
  const h = event.headers || {};
  return h[name] || h[name.toLowerCase()] || '';
}

function allowedOrigin(event) {
  const origin = header(event, 'origin');
  const referer = header(event, 'referer');
  const src = origin || (referer.match(/^https?:\/\/[^/]+/) || [''])[0];
  if (!src) return null;
  // Sama osoite kuin sivustolla itsellään (toimii myös omalla verkkotunnuksella)
  const host = header(event, 'x-forwarded-host') || header(event, 'host');
  try {
    if (host && new URL(src).host === host) return src;
  } catch (e) { /* ignore */ }
  return ALLOWED_ORIGINS.some(re => re.test(src)) ? src : null;
}

function reply(statusCode, obj, origin) {
  const headers = { 'Content-Type': 'application/json' };
  if (origin) { headers['Access-Control-Allow-Origin'] = origin; headers['Vary'] = 'Origin'; }
  return { statusCode, headers, body: JSON.stringify(obj) };
}

exports.handler = async function (event) {
  if (event.httpMethod !== 'POST') {
    return { statusCode: 405, body: 'Method Not Allowed' };
  }

  const origin = allowedOrigin(event);
  if (!origin) {
    console.log('Torjuttu pyyntö, origin:', header(event, 'origin'), 'host:', header(event, 'host'));
    return reply(403, { error: 'forbidden_origin' });
  }

  const ANTHROPIC_API_KEY = process.env.ANTHROPIC_API_KEY;
  if (!ANTHROPIC_API_KEY) {
    console.log('ANTHROPIC_API_KEY puuttuu Netlifyn ympäristömuuttujista');
    return reply(500, { error: 'api_key_missing' }, origin);
  }

  if ((event.body || '').length > MAX_BODY_BYTES) {
    return reply(413, { error: 'request_too_large' }, origin);
  }

  let body;
  try { body = JSON.parse(event.body || '{}'); } catch (e) { return reply(400, { error: 'bad_json' }, origin); }
  const messages = Array.isArray(body.messages) ? body.messages.slice(-10) : [];
  if (!messages.length) return reply(400, { error: 'no_messages' }, origin);
  const system = typeof body.system === 'string' ? body.system.slice(0, 8000) : '';

  let last = null;
  for (const model of MODELS) {
    try {
      const response = await fetch('https://api.anthropic.com/v1/messages', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-api-key': ANTHROPIC_API_KEY,
          'anthropic-version': '2023-06-01'
        },
        body: JSON.stringify({ model, max_tokens: MAX_TOKENS, system, messages })
      });
      const data = await response.json().catch(() => ({}));
      if (response.ok) return reply(200, data, origin);

      const errType = (data.error && data.error.type) || 'api_error';
      const errMsg = (data.error && data.error.message) || '';
      console.log('Anthropic API -virhe', response.status, model, errType, errMsg);
      last = { status: response.status, error: errType, message: errMsg.slice(0, 200) };
      // Kokeillaan seuraavaa mallia vain, jos tätä mallia ei löytynyt
      if (response.status === 404 || /model/i.test(errMsg)) continue;
      break;
    } catch (err) {
      console.log('Yhteysvirhe Anthropic API:in', err && err.message);
      last = { status: 502, error: 'network_error', message: '' };
      break;
    }
  }
  return reply(last ? last.status : 500, { error: last ? last.error : 'server_error', message: last ? last.message : '' }, origin);
};
