// First party visit tracking for sabraandcompany.com.
//   POST /api/track                 page view / heartbeat from js/track.js (public)
//   GET  /api/track?sessions=1&days=28   session list for /admin/visitors.html (admin)
//   GET  /api/track?session=<id>         one session with its page views (admin)
// Location comes from Vercel's edge headers (city level, no lookup service).
// Storage: Supabase tables site_sessions and site_pageviews, via lib/site-store.js.

const crypto = require('crypto');
const store = require('../lib/site-store');

function verifySession(req) {
  const secret = process.env.ADMIN_SECRET;
  if (!secret) return false;
  const m = (req.headers.cookie || '').match(/sc_admin=([^;]+)/);
  if (!m) return false;
  const [expStr, sig] = decodeURIComponent(m[1]).split('.');
  if (!expStr || !sig) return false;
  const expected = crypto.createHmac('sha256', secret).update(expStr).digest('hex');
  if (sig.length !== expected.length) return false;
  if (!crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expected))) return false;
  return Number(expStr) > Date.now();
}

// 'moto g power (2022)' is the phone Google pretends to be when it renders a page (Googlebot, URL Inspection, PageSpeed)
const BOT = /bot|crawl|spider|slurp|facebookexternalhit|preview|headless|lighthouse|pingdom|gtmetrix|uptime|monitor|python-requests|curl\/|wget\/|moto g power \(2022\)/i;
const SEARCH = /(^|\.)(google|bing|yahoo|duckduckgo|ecosia|yandex|baidu|brave)\./i;
const SOCIAL = /(^|\.)(instagram|facebook|pinterest|linkedin|tiktok|t\.co|twitter|x\.com|youtube|threads|reddit|nextdoor)\b/i;
const AI = /(^|\.)(chatgpt|openai|perplexity|claude|anthropic|gemini\.google|copilot\.microsoft|you\.com|phind)\./i;

function classify(referrer, utm) {
  const medium = (utm.utm_medium || '').toLowerCase(), src = (utm.utm_source || '').toLowerCase();
  if (/cpc|ppc|paid|ads?$/.test(medium)) return { channel: 'Paid', source: src || 'ads' };
  if (/email|newsletter/.test(medium) || /resend|newsletter/.test(src)) return { channel: 'Email', source: src || 'email' };
  if (/social/.test(medium)) return { channel: 'Organic Social', source: src || 'social' };
  let host = '';
  try { host = new URL(referrer).hostname.replace(/^www\./, ''); } catch (e) {}
  if (!host || /sabraandcompany\.com$/.test(host)) return { channel: src ? 'Campaign' : 'Direct', source: src || '(direct)' };
  if (AI.test(host)) return { channel: 'AI Assistants', source: host };
  if (SEARCH.test(host)) return { channel: 'Organic Search', source: host };
  if (SOCIAL.test(host)) return { channel: 'Organic Social', source: host };
  return { channel: 'Referral', source: host };
}

function readBody(req) {
  if (req.body && typeof req.body === 'object') return Promise.resolve(req.body);
  return new Promise(resolve => {
    let data = ''; req.on('data', c => { data += c; if (data.length > 20000) req.destroy(); });
    req.on('end', () => { try { resolve(JSON.parse(data)); } catch (e) { resolve(null); } });
  });
}

function geo(req) {
  const h = req.headers, d = v => { try { return v ? decodeURIComponent(String(v)) : ''; } catch (e) { return String(v || ''); } };
  const ip = (h['x-real-ip'] || String(h['x-forwarded-for'] || '').split(',')[0] || '').trim();
  return { ip, city: d(h['x-vercel-ip-city']), region: d(h['x-vercel-ip-country-region']), country: d(h['x-vercel-ip-country']),
    zip: d(h['x-vercel-ip-postal-code']), lat: h['x-vercel-ip-latitude'] ? Number(h['x-vercel-ip-latitude']) : null, lon: h['x-vercel-ip-longitude'] ? Number(h['x-vercel-ip-longitude']) : null };
}

module.exports = async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');

  if (req.method === 'GET') {
    if (!verifySession(req)) return res.status(401).json({ ok: false, error: 'Sign in to the dashboard first.' });
    try {
      if (req.query.session) {
        const s = await store.getSession(String(req.query.session).slice(0, 40));
        if (!s) return res.status(404).json({ ok: false, error: 'Session not found.' });
        return res.status(200).json({ ok: true, session: s });
      }
      const days = Math.min(90, Math.max(1, parseInt(req.query.days, 10) || 28));
      return res.status(200).json({ ok: true, days, rows: await store.listSessions(days) });
    } catch (e) { return res.status(500).json({ ok: false, error: e.message }); }
  }

  if (req.method !== 'POST') { res.setHeader('Allow', 'GET, POST'); return res.status(405).end(); }
  // only accept beacons from the site itself
  const origin = String(req.headers.origin || req.headers.referer || '');
  if (origin && !/^https?:\/\/(www\.)?sabraandcompany\.com(\/|$)|^https?:\/\/localhost|^https?:\/\/127\.0\.0\.1|vercel\.app/.test(origin)) return res.status(204).end();

  const b = await readBody(req);
  if (!b || !b.s || !b.s.id || !b.s.visitor_id) return res.status(204).end();
  const s = b.s, v = b.v || {};
  const ok = x => typeof x === 'string' && /^[a-z0-9]{8,40}$/i.test(x);
  if (!ok(s.id) || !ok(s.visitor_id)) return res.status(204).end();

  const session = { id: s.id, visitor_id: s.visitor_id };
  if (s.landing_url) {               // first beacon of the session carries the details
    const utm = s.utm && typeof s.utm === 'object' ? s.utm : {};
    const c = classify(s.referrer || '', utm);
    const g = geo(req);
    const ua = String(s.user_agent || req.headers['user-agent'] || '').slice(0, 300);
    Object.assign(session, {
      landing_url: String(s.landing_url).slice(0, 600), referrer: String(s.referrer || '').slice(0, 600),
      channel: c.channel, source: c.source, utm, click_ids: s.click_ids && typeof s.click_ids === 'object' ? s.click_ids : {},
      device: String(s.device || '').slice(0, 20), browser: String(s.browser || '').slice(0, 20), os: String(s.os || '').slice(0, 20),
      screen: String(s.screen || '').slice(0, 20), language: String(s.language || '').slice(0, 20), tz: String(s.tz || '').slice(0, 60),
      user_agent: ua, bot: BOT.test(ua), ...g,
    });
  }
  if (b.lead && typeof b.lead === 'object' && b.lead.email) {
    session.lead = true; session.lead_email = String(b.lead.email).slice(0, 120); session.lead_name = String(b.lead.name || '').slice(0, 80);
  }
  const view = v.path ? {
    path: String(v.path).slice(0, 300), title: String(v.title || '').slice(0, 160), entered_at: v.entered_at,
    left_at: v.left_at || null, active_s: Math.max(0, Math.min(7200, parseInt(v.active_s, 10) || 0)), scroll: Math.max(0, Math.min(100, parseInt(v.scroll, 10) || 0)),
  } : {};
  if (view.path && !/^\d{4}-\d{2}-\d{2}T/.test(String(view.entered_at))) return res.status(204).end();

  try { await store.track(session, view); }
  catch (e) { // never let tracking break the page; keep the last error where we can see it
    try { await store.put('track_error', { at: new Date().toISOString(), error: String(e.message || e).slice(0, 300) }); } catch (e2) {}
  }
  return res.status(204).end();
};
