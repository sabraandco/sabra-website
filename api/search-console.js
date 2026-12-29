// Fetches Search Console performance data for sabraandcompany.com.
// Returns top queries and per-page clicks/impressions for the last 28 days.
// Requires Google OAuth (connect via Setup tab in SEO dashboard).

const { getToken } = require('../lib/google-token');
const { findSearchSite } = require('../lib/search-site');

const DAYS = 28;

function dateStr(daysAgo) {
  const d = new Date();
  d.setDate(d.getDate() - daysAgo);
  return d.toISOString().slice(0, 10);
}

async function scPost(token, site, body) {
  const r = await fetch(
    `https://searchconsole.googleapis.com/webmasters/v3/sites/${encodeURIComponent(site)}/searchAnalytics/query`,
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        startDate: dateStr(DAYS),
        endDate: dateStr(1),
        rowLimit: 25,
        ...body,
      }),
    }
  );
  return r.json();
}

const Dash = require('../lib/seo-dash');
const { verifySession } = require('../lib/admin-session');

// The range the dashboard asks for: ?days=7..480 and an optional last day ?end=YYYY-MM-DD
function rangeOf(req) {
  const days = Math.min(Math.max(parseInt(req.query.days || '28', 10) || 28, 7), 480);
  const end = /^\d{4}-\d{2}-\d{2}$/.test(String(req.query.end || '')) ? String(req.query.end) : null;
  return { days, end };
}
function readBody(req) {
  if (req.body && typeof req.body === 'object') return req.body;
  try { return JSON.parse(req.body || '{}'); } catch (e) { return {}; }
}

module.exports = async function handler(req, res) {
  const isKeywords = !!req.query.keywords;
  if (req.method !== 'GET' && !(isKeywords && req.method === 'POST')) {
    res.setHeader('Allow', 'GET');
    return res.status(405).json({ ok: false, error: 'Method not allowed' });
  }

  // ?keywords=1 POST { action: 'add' | 'remove', term }: the watched keywords list (admin sign-in only)
  if (isKeywords && req.method === 'POST') {
    if (!verifySession(req)) return res.status(401).json({ ok: false, error: 'Sign in to the admin again.' });
    const store = require('../lib/site-store');
    const body = readBody(req), term = Dash.cleanTerm(body.term);
    if (!term) return res.status(400).json({ ok: false, error: 'Type a keyword to watch.' });
    try {
      const saved = (await store.get('watch_keywords').catch(() => null)) || {};
      const list = Array.isArray(saved.keywords) ? saved.keywords : [];
      if (body.action === 'add') {
        if (!list.some((k) => k.term === term)) {
          if (list.length >= 40) return res.status(400).json({ ok: false, error: 'You can watch up to 40 keywords. Remove one first.' });
          list.push({ term, added: new Date().toISOString().slice(0, 10) });
        }
      } else if (body.action === 'remove') {
        const i = list.findIndex((k) => k.term === term); if (i > -1) list.splice(i, 1);
      } else return res.status(400).json({ ok: false, error: 'Unknown action' });
      await store.put('watch_keywords', { keywords: list });
      return res.status(200).json({ ok: true, keywords: list });
    } catch (e) { return res.status(500).json({ ok: false, error: e.message }); }
  }

  let token, setCookies;
  try {
    ({ token, setCookies } = await getToken(req));
  } catch (e) {
    // the dashboard shows "connect Google" instead of an error for these two
    if (req.query.dash || isKeywords) {
      res.setHeader('Cache-Control', 'no-store');
      let keywords = [];
      if (isKeywords) { try { keywords = (((await require('../lib/site-store').get('watch_keywords')) || {}).keywords) || []; } catch (x) {} }
      return res.status(200).json({ configured: false, missing: ['Google connection'], error: e.message, keywords });
    }
    return res.status(e.status || 500).json({ ok: false, error: e.message });
  }

  if (setCookies && setCookies.length) res.setHeader('Set-Cookie', setCookies);

  // ?dash=1&days=28[&end=YYYY-MM-DD]: everything the SEO dashboard shows from Search Console
  if (req.query.dash) {
    try {
      const site = await findSearchSite(token);
      const data = await Dash.gscDash(token, site, rangeOf(req));
      res.setHeader('Cache-Control', 'private, max-age=600');
      return res.status(200).json(data);
    } catch (e) { return res.status(200).json({ configured: true, error: e.message }); }
  }

  // ?keywords=1&days=28: the watched keywords with their numbers
  if (isKeywords) {
    const store = require('../lib/site-store');
    let list = [];
    try { list = (((await store.get('watch_keywords')) || {}).keywords) || []; } catch (e) {}
    try {
      const site = await findSearchSite(token);
      res.setHeader('Cache-Control', 'no-store');
      return res.status(200).json(await Dash.watchData(token, site, list, rangeOf(req)));
    } catch (e) { return res.status(200).json({ configured: true, error: e.message, keywords: list }); }
  }

  // ?inspect=<page url>: ask Google for this page's index status and the
  // direct Search Console link (used by the dashboard's Request indexing button)
  if (req.query.inspect) {
    res.setHeader('Cache-Control', 'no-store');
    let u;
    try { u = new URL(String(req.query.inspect)); } catch (e) { return res.status(400).json({ ok: false, error: 'Bad page address.' }); }
    if (!/(^|\.)sabraandcompany\.com$/i.test(u.hostname)) return res.status(400).json({ ok: false, error: 'Only sabraandcompany.com pages.' });
    try {
      const site = await findSearchSite(token);
      const r = await fetch('https://searchconsole.googleapis.com/v1/urlInspection/index:inspect', {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ inspectionUrl: u.href, siteUrl: site }),
      });
      const j = await r.json();
      if (!r.ok || j.error) return res.status(400).json({ ok: false, error: (j.error && j.error.message) || 'Inspection failed' });
      const ir = j.inspectionResult || {}, st = ir.indexStatusResult || {};
      return res.status(200).json({ ok: true, link: ir.inspectionResultLink || '', verdict: st.verdict || '', state: st.coverageState || '' });
    } catch (e) {
      return res.status(500).json({ ok: false, error: e.message });
    }
  }

  // ?indexed=1: how many pages in the sitemap Google has indexed right now (the admin Overview tile)
  if (req.query.indexed) {
    res.setHeader('Cache-Control', 'no-store');
    // Google renders every page it inspects, so this runs at most once a day; the rest of the time the saved answer is returned
    const store = require('../lib/site-store');
    try {
      const saved = await store.get('indexed_check').catch(() => null);
      if (saved && saved.checkedAt && Date.now() - new Date(saved.checkedAt).getTime() < 24 * 3600 * 1000 && !req.query.fresh) return res.status(200).json(Object.assign({ ok: true, cached: true }, saved));
    } catch (e) {}
    try {
      const site = await findSearchSite(token);
      const sm = await (await fetch('https://www.sabraandcompany.com/sitemap.xml')).text();
      const urls = []; sm.replace(/<loc>\s*([^<\s]+)\s*<\/loc>/g, (_, u) => { urls.push(u); });
      const results = await Promise.all(urls.map(async u => {
        try {
          const r = await fetch('https://searchconsole.googleapis.com/v1/urlInspection/index:inspect', {
            method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
            body: JSON.stringify({ inspectionUrl: u, siteUrl: site }),
          });
          const j = await r.json(); const ir = j.inspectionResult || {}, st = ir.indexStatusResult || {};
          if (j.error) return { url: u, verdict: '', state: 'error', error: j.error.message || 'Inspection failed' };
          return { url: u, verdict: st.verdict || '', state: st.coverageState || '', lastCrawl: st.lastCrawlTime || null,
            googleCanonical: st.googleCanonical || '', userCanonical: st.userCanonical || '', fetch: st.pageFetchState || '',
            richResults: (((ir.richResultsResult || {}).detectedItems) || []).map(d => d.richResultType).filter(Boolean) };
        } catch (e) { return { url: u, verdict: '', state: 'error', error: e.message }; }
      }));
      const notIndexed = results.filter(x => x.verdict !== 'PASS').map(x => ({ url: x.url, verdict: x.verdict, state: x.state }));
      const out = { total: urls.length, indexed: urls.length - notIndexed.length, notIndexed, pages: results, checkedAt: new Date().toISOString() };
      try { await store.put('indexed_check', out); } catch (e) {}
      return res.status(200).json(Object.assign({ ok: true }, out));
    } catch (e) { return res.status(500).json({ ok: false, error: e.message }); }
  }

  try {
    // Top queries
    const site = await findSearchSite(token);
    const [queriesData, pagesData] = await Promise.all([
      scPost(token, site, { dimensions: ['query'] }),
      scPost(token, site, { dimensions: ['page'] }),
    ]);

    if (queriesData.error) {
      return res.status(400).json({ ok: false, error: queriesData.error.message });
    }

    const queries = (queriesData.rows || []).map(r => ({
      query: r.keys[0],
      clicks: r.clicks,
      impressions: r.impressions,
      ctr: r.ctr,
      position: r.position,
    }));

    const pages = (pagesData.rows || []).map(r => ({
      page: r.keys[0],
      clicks: r.clicks,
      impressions: r.impressions,
      ctr: r.ctr,
      position: r.position,
    }));

    return res.status(200).json({ ok: true, site, queries, pages });
  } catch (e) {
    return res.status(500).json({ ok: false, error: 'Search Console request failed: ' + e.message });
  }
};
