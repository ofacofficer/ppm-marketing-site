// Same-origin forwarder to the NJ landlord compliance tracker service (the `landlord-tracker` edge
// function in the OS). Runs as a Vercel Node serverless function, like api/signup.js, so the
// tracker page is immune to ad-blockers and CORS.
//
//   POST /api/landlord-tracker/   one action ({ action: 'config' | 'preview' | 'start' | 'link' |
//                                 'open' | 'property_save' | ... }), forwarded as-is. Upstream owns
//                                 validation, limits, the go-live switch and the honeypot.
//
// Nothing is cached: every answer but `config` is about one visitor, and `config` is cheap.
const UPSTREAM = 'https://tpwnpzpuqrgbzislgoif.supabase.co/functions/v1/landlord-tracker';
const TIMEOUT_MS = 10000;
const MAX_BODY_BYTES = 64000;

// The visitor's address, so upstream's per-visitor limits see the visitor and not this function's
// Vercel egress address. Same sources and the same test as api/lead.js.
const IP_LIKE = /^(?:\d{1,3}(?:\.\d{1,3}){3}|(?=(?:[^:]*:){2})[0-9A-Fa-f:.]+)$/;

function headerValue(req, name) {
  const v = req.headers && req.headers[name];
  return Array.isArray(v) ? v[0] : v;
}

function visitorIp(req) {
  const xff = headerValue(req, 'x-forwarded-for');
  const candidates = [
    headerValue(req, 'x-vercel-forwarded-for'),
    headerValue(req, 'x-real-ip'),
    typeof xff === 'string' ? xff.split(',')[0] : undefined,
    req.socket && req.socket.remoteAddress
  ];
  for (const c of candidates) {
    if (typeof c !== 'string') continue;
    const v = c.trim();
    if (v) return v.length <= 45 && IP_LIKE.test(v) ? v : null;
  }
  return null;
}

function send(res, status, body) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json');
  res.setHeader('Cache-Control', 'no-store');
  res.end(typeof body === 'string' ? body : JSON.stringify(body));
}

module.exports = async (req, res) => {
  if (req.method !== 'POST') return send(res, 405, { ok: false, error: 'method_not_allowed' });

  let body = req.body;
  if (typeof body === 'string') {
    try { body = JSON.parse(body); } catch (err) { body = null; }
  }
  if (body === null || typeof body !== 'object' || Array.isArray(body)) return send(res, 400, { ok: false, error: 'invalid_json' });
  const text = JSON.stringify(body);
  if (text.length > MAX_BODY_BYTES) return send(res, 413, { ok: false, error: 'too_large' });

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), TIMEOUT_MS);
  const headers = { 'Content-Type': 'application/json' };
  const ip = visitorIp(req);
  if (ip) headers['x-forwarded-for'] = ip;
  try {
    const upstream = await fetch(UPSTREAM, { method: 'POST', headers, body: text, signal: controller.signal });
    return send(res, upstream.status, await upstream.text());
  } catch (err) {
    return send(res, 502, { ok: false, error: 'unavailable' });
  } finally {
    clearTimeout(timeoutId);
  }
};
