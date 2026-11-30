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
  if (!r.ok || j.return === false) {
    const code = j.status_code || r.status, detail = Array.isArray(j.message) ? j.message.join(' ') : (j.message || j.error || '');
    const HINT = { 407: 'The message has words this route blocks. Use Edit text and try simpler words.', 411: 'The mobile number is not valid.', 412: 'The Fast2SMS API key is wrong.', 416: 'Fast2SMS wallet balance is too low. Recharge it.', 417: 'Use English letters in the message.', 995: 'Fast2SMS blocks repeated SMS to the same number. Wait a while and try again.', 998: 'Use the DLT or Quick SMS route.', 999: 'Make one recharge of at least Rs.100 in the Fast2SMS wallet first.' };
    throw new Error('Fast2SMS ' + code + (detail ? ': ' + detail : '') + (HINT[code] ? '. ' + HINT[code] : ''));
  }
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

process.env.TZ = process.env.TZ || 'Asia/Kolkata';
const REDIS = E.UPSTASH_REDIS_REST_URL, RTOKEN = E.UPSTASH_REDIS_REST_TOKEN, FILE = path.join(__dirname, 'data.json');
const HU = (E.HOST_USER || 'umf.host').toLowerCase(), MU = (E.MANAGER_USER || 'umf.manager').toLowerCase();
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const fmt = (d) => d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
const dfmt = (s) => { const p = String(s).split('-'); return p[2] + '-' + MON[+p[1] - 1] + '-' + p[0]; };
const todayD = () => new Date(new Date().toDateString());
const endDate = (l) => { const d = new Date(l.start + 'T00:00:00'); if (l.days) d.setDate(d.getDate() + l.days); else d.setMonth(d.getMonth() + l.months); if (l.adj) d.setDate(d.getDate() + l.adj); return d; };
const dleft = (l) => Math.round((endDate(l) - todayD()) / 864e5);
const inr = (n) => '\u20b9' + Math.round(n).toLocaleString('en-IN');
const uid = () => Math.random().toString(36).slice(2, 9);
const arr = (x) => Array.isArray(x) ? x : [];
const eq = (a, b) => crypto.timingSafeEqual(crypto.createHash('sha256').update(String(a)).digest(), crypto.createHash('sha256').update(String(b)).digest());

// ---- saved data (kept in Upstash Redis if set, otherwise in a file) ----
const rd = async (cmd) => {
  const r = await fetch(REDIS, { method: 'POST', headers: { Authorization: 'Bearer ' + RTOKEN, 'Content-Type': 'application/json' }, body: JSON.stringify(cmd) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || j.error) throw new Error(j.error || 'Database error ' + r.status);
  return j.result;
};
const blank = () => ({ customers: [], loans: [], tx: [], notes: [], sms: [], keys: {}, rev: 0 });
let ST = blank();
async function loadState() {
  if (REDIS) { const v = await rd(['GET', 'umf:state']); ST = v ? JSON.parse(v) : blank(); }
  else { try { ST = JSON.parse(fs.readFileSync(FILE, 'utf8')); } catch { ST = blank(); } }
  runCheck();
}
async function saveState(bump) {
  if (bump) ST.rev++;
  const s = JSON.stringify(ST);
  if (REDIS) await rd(['SET', 'umf:state', s]); else fs.writeFileSync(FILE, s);
}
// loan alerts for customer and manager (created once per loan and event)
function runCheck() {
  let ch = false;
  const note = (to, text, key) => { if (ST.keys[key]) return; ST.keys[key] = 1; ST.notes.unshift({ id: uid(), to, text, date: fmt(todayD()), read: false }); ch = true; };
  ST.loans.forEach(l => {
    const c = ST.customers.find(x => x.id === l.cid); if (!c) return;
    const d = dleft(l), e = dfmt(fmt(endDate(l))), k = l.id + '-' + (l.adj || 0), amt = inr(l.amount);
    if (d < 0) { note(l.cid, `Hello ${c.name}, your loan of ${amt} ended on ${e}.`, 'end-' + k); note('manager', `${c.name}'s loan of ${amt} ended on ${e}.`, 'mend-' + k); }
    else if (d <= 7) { note(l.cid, `Hello ${c.name}, your loan ends in ${d} days (${e}).`, 'soon-' + k); note('manager', `${c.name}'s loan ends in ${d} days (${e}).`, 'msoon-' + k); }
  });
  return ch;
}

// ---- login tokens ----
const sign = (o) => { const b = Buffer.from(JSON.stringify(o)).toString('base64url'); return b + '.' + crypto.createHmac('sha256', SECRET).update(b).digest('base64url'); };
const verify = (t) => {
  const [b, sg] = String(t).split('.'); if (!b || !sg) return null;
  const e = crypto.createHmac('sha256', SECRET).update(b).digest('base64url');
  if (e.length !== sg.length || !crypto.timingSafeEqual(Buffer.from(e), Buffer.from(sg))) return null;
  try { const o = JSON.parse(Buffer.from(b, 'base64url')); return o.exp > Date.now() ? o : null; } catch { return null; }
};
const who = (req) => verify((req.headers.authorization || '').replace(/^Bearer /, ''));
const view = (w) => w.r !== 'customer' ? ST : { customers: ST.customers.filter(c => c.id === w.c), loans: ST.loans.filter(l => l.cid === w.c), tx: ST.tx.filter(t => t.cid === w.c), notes: ST.notes.filter(n => n.to === w.c), sms: [], keys: {}, rev: ST.rev };
const readBody = async (req, limit) => { let b = ''; for await (const c of req) { b += c; if (b.length > limit) return null; } return b; };
const loginFails = {};

let stamp = [];
const limited = () => { const t = Date.now(); stamp = stamp.filter(x => t - x < 60000); if (stamp.length >= 120) return true; stamp.push(t); return false; };
const same = (a, b) => { const x = Buffer.from(String(a)), y = Buffer.from(SECRET); return x.length === y.length && crypto.timingSafeEqual(x, y); };

const server = http.createServer(async (req, res) => {
  res.setHeader('Access-Control-Allow-Origin', E.ALLOWED_ORIGIN || '*');
  res.setHeader('Access-Control-Allow-Headers', 'content-type, x-api-secret, authorization');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, OPTIONS');
  const out = (c, o) => { res.writeHead(c, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(o)); };
  if (req.method === 'OPTIONS') { res.writeHead(204); return res.end(); }
  if (req.method === 'GET' && req.url === '/health') return out(200, { ok: true, provider: PROV });
  if (req.method === 'GET' && (req.url === '/' || req.url === '/index.html')) {
    try { const h = fs.readFileSync(path.join(__dirname, 'index.html')); res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' }); return res.end(h); }
    catch { return out(404, { error: 'index.html not found next to server.js' }); }
  }
  const url = req.url.split('?')[0], ip = String(req.headers['x-forwarded-for'] || req.socket.remoteAddress || '').split(',')[0].trim();
  try {
    if (url === '/api/login' && req.method === 'POST') {
      if (!E.HOST_PASS && !E.MANAGER_PASS) return out(500, { error: 'Staff login is not set up on the server. Add HOST_PASS and MANAGER_PASS.' });
      const f = loginFails[ip] || { n: 0, until: 0 };
      if (Date.now() < f.until) return out(429, { error: 'Too many wrong attempts. Try again in 10 minutes.' });
      let j; try { j = JSON.parse(await readBody(req, 2000)); } catch { return out(400, { error: 'Bad request' }); }
      let t = null, msg = 'Wrong username or password.';
      if (j.kind === 'staff') {
        const u = String(j.username || '').trim().toLowerCase(), p = String(j.password || '');
        if (E.HOST_PASS && eq(u, HU) && eq(p, E.HOST_PASS)) t = { r: 'host' };
        else if (E.MANAGER_PASS && eq(u, MU) && eq(p, E.MANAGER_PASS)) t = { r: 'manager' };
      } else {
        msg = 'Account number not found.';
        const a = String(j.acc || '').trim().toUpperCase(), c = a && ST.customers.find(x => String(x.acc || '').toUpperCase() === a);
        if (c) t = { r: 'customer', c: c.id };
      }
      if (!t) { f.n++; if (f.n >= 8) { f.until = Date.now() + 600000; f.n = 0; } loginFails[ip] = f; return out(401, { error: msg }); }
      delete loginFails[ip]; t.exp = Date.now() + 90 * 864e5;
      return out(200, { token: sign(t), role: t.r, cid: t.c });
    }
    if (url === '/api/state' || url === '/api/read') {
      const w = who(req);
      if (!w || (w.r === 'customer' && !ST.customers.some(c => c.id === w.c))) return out(401, { error: 'Please log in again' });
      if (url === '/api/read' && req.method === 'POST') {
        const to = w.r === 'customer' ? w.c : 'manager'; ST.notes.forEach(n => { if (n.to === to) n.read = true; });
        await saveState(false); return out(200, { ok: true });
      }
      if (url === '/api/state' && req.method === 'GET') { if (runCheck()) await saveState(false); return out(200, view(w)); }
      if (url === '/api/state' && req.method === 'PUT') {
        if (w.r !== 'host') return out(403, { error: 'Only the host can change data' });
        const raw = await readBody(req, 900000); if (raw === null) return out(413, { error: 'Data too large' });
        let j; try { j = JSON.parse(raw); } catch { return out(400, { error: 'Bad request' }); }
        const nx = j.state || {};
        if (Number(j.rev) !== ST.rev) return out(409, { error: 'Data was changed on another device', rev: ST.rev });
        const clean = { customers: arr(nx.customers), loans: arr(nx.loans), tx: arr(nx.tx), sms: arr(nx.sms), notes: [], keys: {}, rev: ST.rev };
        if (clean.customers.length || !ST.customers.length) {   // empty customers = "Reset": start fresh
          const have = new Set(ST.notes.map(n => n.id)), ids = new Set(clean.customers.map(c => c.id));
          clean.notes = arr(nx.notes).filter(n => !have.has(n.id)).concat(ST.notes).filter(n => n.to === 'manager' || ids.has(n.to));
          clean.keys = Object.assign({}, nx.keys, ST.keys);
        }
        const prev = ST; ST = clean; runCheck();
        try { await saveState(true); } catch (e) { ST = prev; return out(502, { error: 'Could not save to the database: ' + e.message }); }
        return out(200, { rev: ST.rev, notes: ST.notes, keys: ST.keys });
      }
    }
  } catch (e) { return out(500, { error: e.message }); }
  if (req.method !== 'POST' || req.url !== '/send') return out(404, { error: 'Not found' });
  const w = who(req);
  if (!same(req.headers['x-api-secret'] || '') && !(w && w.r === 'host')) return out(401, { error: 'Please log in as host' });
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
  out(200, { ok: true, provider: PROV, results });
});
loadState().then(() => server.listen(PORT, () => console.log('Server running on port ' + PORT + ' (SMS provider: ' + PROV + ', data: ' + (REDIS ? 'Upstash Redis' : 'local file, NOT permanent on Render') + ')'))).catch(e => { console.error('Could not load saved data:', e.message); process.exit(1); });
