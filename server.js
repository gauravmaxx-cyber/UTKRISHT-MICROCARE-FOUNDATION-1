// Small SMS gateway. No packages to install: needs only Node.js 18 or newer.
const http = require('http'), crypto = require('crypto'), fs = require('fs'), path = require('path');
const E = process.env, PORT = E.PORT || 3000, SECRET = E.SMS_API_SECRET || '', PROV = (E.SMS_PROVIDER || 'log').toLowerCase();
if (SECRET.length < 16) { console.error('Set SMS_API_SECRET to a long secret (16+ characters).'); process.exit(1); }

const digits = (n) => { let d = String(n).replace(/\D/g, ''); if (d.length === 12 && d.startsWith('91')) d = d.slice(2); if (d.length === 11 && d[0] === '0') d = d.slice(1); return /^[6-9]\d{9}$/.test(d) ? d : null; };

async function fast2sms(num, msg) {
  const r = await fetch(E.FAST2SMS_URL || 'https://www.fast2sms.com/dev/bulkV2', {
    method: 'POST', headers: { authorization: E.FAST2SMS_KEY || '', 'Content-Type': 'application/json' },
    body: JSON.stringify({ route: E.FAST2SMS_ROUTE || 'q', message: msg, language: 'english', flash: 0, numbers: num })
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || j.return === false) throw new Error(String(j.message || 'Provider error ' + r.status));
}
async function twilio(num, msg) {
  const { TWILIO_SID: sid, TWILIO_TOKEN: tok, TWILIO_FROM: from } = E;
  const r = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${sid}/Messages.json`, {
    method: 'POST', headers: { Authorization: 'Basic ' + Buffer.from(sid + ':' + tok).toString('base64') },
    body: new URLSearchParams({ To: '+91' + num, From: from, Body: msg })
  });
  if (!r.ok) throw new Error('Twilio error ' + r.status + ' ' + (await r.text()).slice(0, 120));
}
const send = async (num, msg) => {
  if (PROV === 'fast2sms') return fast2sms(num, msg);
  if (PROV === 'twilio') return twilio(num, msg);
  console.log('[log mode, no SMS sent]', num, msg);
};

let stamp = [];
const limited = () => { const t = Date.now(); stamp = stamp.filter(x => t - x < 60000); if (stamp.length >= 120) return true; stamp.push(t); return false; };
const same = (a, b) => { const x = Buffer.from(String(a)), y = Buffer.from(SECRET); return x.length === y.length && crypto.timingSafeEqual(x, y); };

http.createServer(async (req, res) => {
  res.setHeader('Access-Control-Allow-Origin', E.ALLOWED_ORIGIN || '*');
  res.setHeader('Access-Control-Allow-Headers', 'content-type, x-api-secret');
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  const out = (c, o) => { res.writeHead(c, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(o)); };
  if (req.method === 'OPTIONS') { res.writeHead(204); return res.end(); }
  if (req.method === 'GET' && req.url === '/health') return out(200, { ok: true, provider: PROV });
  if (req.method === 'GET' && (req.url === '/' || req.url === '/index.html')) {
    try { const h = fs.readFileSync(path.join(__dirname, 'index.html')); res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }); return res.end(h); }
    catch { return out(404, { error: 'index.html not found next to server.js' }); }
  }
  if (req.method !== 'POST' || req.url !== '/send') return out(404, { error: 'Not found' });
  if (!same(req.headers['x-api-secret'] || '')) return out(401, { error: 'Wrong secret key' });
  if (limited()) return out(429, { error: 'Too many messages, wait a minute' });
  let body = ''; for await (const c of req) { body += c; if (body.length > 8000) return out(413, { error: 'Too large' }); }
  let j; try { j = JSON.parse(body); } catch { return out(400, { error: 'Bad request' }); }
  const msg = String(j.message || '').trim(), list = [].concat(j.to || []).slice(0, 200);
  if (!msg || msg.length > 300 || !list.length) return out(400, { error: 'Message (up to 300 characters) and number are required' });
  const results = [];
  for (const raw of list) {
    const n = digits(raw);
    if (!n) { results.push({ to: raw, ok: false, error: 'Invalid mobile number' }); continue; }
    try { await send(n, msg); results.push({ to: n, ok: true }); } catch (e) { results.push({ to: n, ok: false, error: e.message }); }
  }
  const bad = results.filter(r => !r.ok);
  if (bad.length === results.length) return out(502, { error: bad[0].error, results });
  out(200, { ok: true, results });
}).listen(PORT, () => console.log('SMS server running on port ' + PORT + ' (provider: ' + PROV + ')'));
