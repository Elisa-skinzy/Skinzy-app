// Skinzy — Claude-välityspalvelin
// Malli ja token-raja lukitaan palvelimella, ja pyynnöt hyväksytään vain Skinzyn omasta osoitteesta,
// jottei kukaan muu voi käyttää API-avainta.

// Mallin voi vaihtaa Netlifyn ympäristömuuttujalla SKINZY_MODEL.
const MODEL = process.env.SKINZY_MODEL || 'claude-sonnet-5-5';
const MAX_TOKENS = 1000;
const MAX_BODY_BYTES = 5 * 1024 * 1024; // kuva pienennetään selaimessa ennen lähetystä
const ALLOWED_ORIGINS = [
  /^https:\/\/skinzy\.netlify\.app$/,
  /^https:\/\/[a-z0-9-]+--skinzy\.netlify\.app$/, // Netlifyn esikatselut
  /^http:\/\/localhost(:\d+)?$/
];

function originAllowed(event) {
  const origin = event.headers.origin || event.headers.Origin || '';
  const referer = event.headers.referer || event.headers.Referer || '';
  const src = origin || (referer.match(/^https?:\/\/[^/]+/) || [''])[0];
  return ALLOWED_ORIGINS.some(re => re.test(src)) ? src : null;
}

exports.handler = async function (event) {
  if (event.httpMethod !== 'POST') {
    return { statusCode: 405, body: 'Method Not Allowed' };
  }

  const origin = originAllowed(event);
  if (!origin) {
    return { statusCode: 403, body: JSON.stringify({ error: 'Forbidden' }) };
  }

  const ANTHROPIC_API_KEY = process.env.ANTHROPIC_API_KEY;
  if (!ANTHROPIC_API_KEY) {
    return { statusCode: 500, body: JSON.stringify({ error: 'API key not configured' }) };
  }

  if ((event.body || '').length > MAX_BODY_BYTES) {
    return { statusCode: 413, body: JSON.stringify({ error: 'Request too large' }) };
  }

  try {
    const body = JSON.parse(event.body || '{}');
    const messages = Array.isArray(body.messages) ? body.messages.slice(-10) : [];
    if (!messages.length) {
      return { statusCode: 400, body: JSON.stringify({ error: 'No messages' }) };
    }

    const response = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': ANTHROPIC_API_KEY,
        'anthropic-version': '2023-06-01'
      },
      body: JSON.stringify({
        model: MODEL,
        max_tokens: MAX_TOKENS,
        system: typeof body.system === 'string' ? body.system.slice(0, 8000) : '',
        messages
      })
    });

    const data = await response.json();

    return {
      statusCode: response.ok ? 200 : response.status,
      headers: {
        'Content-Type': 'application/json',
        'Access-Control-Allow-Origin': origin,
        'Vary': 'Origin'
      },
      body: JSON.stringify(data)
    };
  } catch (err) {
    return {
      statusCode: 500,
      body: JSON.stringify({ error: 'Server error' })
    };
  }
};
