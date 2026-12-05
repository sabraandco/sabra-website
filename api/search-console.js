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

module.exports = async function handler(req, res) {
  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET');
    return res.status(405).json({ ok: false, error: 'Method not allowed' });
  }

  let token, setCookies;
  try {
    ({ token, setCookies } = await getToken(req));
  } catch (e) {
    return res.status(e.status || 500).json({ ok: false, error: e.message });
  }

  if (setCookies && setCookies.length) res.setHeader('Set-Cookie', setCookies);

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
          const j = await r.json(); const st = (j.inspectionResult || {}).indexStatusResult || {};
          return { url: u, verdict: st.verdict || '', state: st.coverageState || '' };
        } catch (e) { return { url: u, verdict: '', state: 'error' }; }
      }));
      const notIndexed = results.filter(x => x.verdict !== 'PASS');
      const out = { total: urls.length, indexed: urls.length - notIndexed.length, notIndexed, checkedAt: new Date().toISOString() };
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
