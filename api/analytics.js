// Fetches GA4 Analytics data for sabraandcompany.com.
// Returns sessions, users, pageviews, daily breakdown, traffic sources,
// top pages and conversion events for the last 28 days.
// Requires Google OAuth (connect via Setup tab) and GA4_PROPERTY_ID env var.

const { getToken, parseCookies } = require('../lib/google-token');
const store = require('../lib/site-store');

async function ga4(token, propertyId, body) {
  const r = await fetch(
    `https://analyticsdata.googleapis.com/v1beta/properties/${propertyId}:runReport`,
    {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    }
  );
  return r.json();
}

module.exports = async function handler(req, res) {
  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET');
    return res.status(405).json({ ok: false, error: 'Method not allowed' });
  }

  // ?status=1 — lightweight token-only check used by the SEO dashboard
  if (req.query.status === '1') {
    res.setHeader('Cache-Control', 'no-store');
    try {
      await getToken(req);
    } catch (e) {
      return res.status(200).json({ connected: false });
    }
    // Keep a server-side copy of the connection (and the PageSpeed key, if the
    // dashboard has one) so the Monday email report can run on its own.
    let reportReady = false;
    try {
      const refresh = parseCookies(req)['g_refresh_token'];
      if (refresh) { await store.saveGoogle(refresh); reportReady = true; }
      const psKey = String(req.headers['x-psi-key'] || '').trim();
      if (/^[A-Za-z0-9_\-]{20,60}$/.test(psKey)) await store.put('psi_key', { key: psKey });
    } catch (e) { /* the report will say it needs reconnecting */ }
    return res.status(200).json({ connected: true, reportReady });
  }

  const propertyId = process.env.GA4_PROPERTY_ID;
  if (req.query.dash && !propertyId) return res.status(200).json({ configured: false, missing: ['GA4_PROPERTY_ID'] });
  if (!propertyId) {
    return res.status(500).json({ ok: false, error: 'GA4_PROPERTY_ID not configured in Vercel environment variables.' });
  }

  let token, setCookies;
  try {
    ({ token, setCookies } = await getToken(req));
  } catch (e) {
    if (req.query.dash) return res.status(200).json({ configured: false, missing: ['Google connection'], error: e.message });
    return res.status(e.status || 500).json({ ok: false, error: e.message });
  }

  if (setCookies && setCookies.length) res.setHeader('Set-Cookie', setCookies);

  // ?dash=1&days=28[&end=YYYY-MM-DD]: everything the SEO dashboard shows from GA4 (lib/seo-dash.js)
  if (req.query.dash) {
    const days = Math.min(Math.max(parseInt(req.query.days || '28', 10) || 28, 7), 365);
    const end = /^\d{4}-\d{2}-\d{2}$/.test(String(req.query.end || '')) ? String(req.query.end) : null;
    try {
      const data = await require('../lib/seo-dash').gaDash(token, propertyId, { days, end });
      res.setHeader('Cache-Control', 'private, max-age=600');
      return res.status(200).json(data);
    } catch (e) { return res.status(200).json({ configured: true, error: e.message }); }
  }

  // ?visitors=1&days=28 — session level rows for /admin/visitors.html
  if (req.query.visitors === '1') {
    res.setHeader('Cache-Control', 'no-store');
    const days = Math.min(90, Math.max(1, parseInt(req.query.days, 10) || 28));
    const range = { startDate: `${days}daysAgo`, endDate: 'today' };
    const dims = ['dateHourMinute', 'sessionDefaultChannelGroup', 'sessionSource', 'sessionCampaignName', 'landingPagePlusQueryString', 'deviceCategory', 'city', 'region', 'country', 'newVsReturning'];
    const mets = ['sessions', 'screenPageViews', 'userEngagementDuration', 'engagedSessions'];
    try {
      // sessions that reached the thank-you page count as leads (same rule as the weekly report)
      const leadsP = ga4(token, propertyId, {
        dateRanges: [range], dimensions: [{ name: 'dateHourMinute' }, { name: 'landingPagePlusQueryString' }], metrics: [{ name: 'sessions' }],
        dimensionFilter: { filter: { fieldName: 'pagePath', stringFilter: { matchType: 'BEGINS_WITH', value: '/thank-you' } } }, limit: 2000,
      });
      const j = await ga4(token, propertyId, {
        dateRanges: [range],
        dimensions: dims.map(n => ({ name: n })),
        metrics: mets.map(n => ({ name: n })),
        orderBys: [{ dimension: { dimensionName: 'dateHourMinute' }, desc: true }],
        limit: 2000,
      });
      if (j.error) return res.status(400).json({ ok: false, error: j.error.message });
      const rows = (j.rows || []).map(r => {
        const d = r.dimensionValues.map(v => v.value), m = r.metricValues.map(v => Number(v.value));
        const t = d[0]; // YYYYMMDDHHmm in the property time zone
        return {
          started: `${t.slice(0,4)}-${t.slice(4,6)}-${t.slice(6,8)}T${t.slice(8,10)}:${t.slice(10,12)}:00`,
          channel: d[1], source: d[2], campaign: d[3] === '(not set)' ? '' : d[3],
          landing: d[4].replace(/^\/index\.html$/, '/'), device: d[5], city: d[6] === '(not set)' ? '' : d[6], region: d[7] === '(not set)' ? '' : d[7], country: d[8],
          returning: d[9] === 'returning',
          sessions: m[0], pages: m[1], active: m[0] ? Math.round(m[2] / m[0]) : 0, engaged: m[3] > 0, lead: false,
        };
      });
      const lj = await leadsP; const leadKeys = new Set((lj.rows || []).map(r => r.dimensionValues[0].value + '|' + r.dimensionValues[1].value.replace(/^\/index\.html$/, '/')));
      rows.forEach(r => { const t = r.started.replace(/[-T:]/g, '').slice(0, 12); if (leadKeys.has(t + '|' + r.landing)) r.lead = true; });
      // AI assistants are not a GA channel; label them by source
      const AI = /chatgpt|openai|perplexity|claude|anthropic|gemini|bard|copilot|bing\.com\/chat|you\.com|phind/i;
      rows.forEach(r => { if (AI.test(r.source)) r.channel = 'AI Assistants'; });
      return res.status(200).json({ ok: true, days, rows });
    } catch (e) {
      return res.status(500).json({ ok: false, error: e.message });
    }
  }

  const range28 = { startDate: '28daysAgo', endDate: 'today' };

  // Wrap each call so one failure doesn't kill the whole response
  async function ga4safe(token, propertyId, body) {
    try { return await ga4(token, propertyId, body); } catch (e) { return {}; }
  }

  try {
    const [summaryData, dailyData, sourcesData, pagesData, eventsData] = await Promise.all([
      // Overall summary
      ga4safe(token, propertyId, {
        dateRanges: [range28],
        metrics: [
          { name: 'sessions' },
          { name: 'activeUsers' },
          { name: 'screenPageViews' },
          { name: 'bounceRate' },
          { name: 'averageSessionDuration' },
        ],
      }),
      // Daily breakdown for chart
      ga4safe(token, propertyId, {
        dateRanges: [range28],
        dimensions: [{ name: 'date' }],
        metrics: [{ name: 'activeUsers' }, { name: 'sessions' }],
        orderBys: [{ dimension: { dimensionName: 'date' } }],
        limit: 30,
      }),
      // Traffic sources
      ga4safe(token, propertyId, {
        dateRanges: [range28],
        dimensions: [{ name: 'sessionDefaultChannelGroup' }],
        metrics: [{ name: 'sessions' }],
        orderBys: [{ metric: { metricName: 'sessions' }, desc: true }],
        limit: 8,
      }),
      // Top pages with avg time
      ga4safe(token, propertyId, {
        dateRanges: [range28],
        dimensions: [{ name: 'pagePath' }],
        metrics: [
          { name: 'screenPageViews' },
          { name: 'activeUsers' },
          { name: 'averageSessionDuration' },
        ],
        orderBys: [{ metric: { metricName: 'screenPageViews' }, desc: true }],
        limit: 10,
      }),
      // Conversion events (use orFilter for compatibility)
      ga4safe(token, propertyId, {
        dateRanges: [range28],
        dimensions: [{ name: 'eventName' }],
        metrics: [{ name: 'eventCount' }],
        dimensionFilter: {
          orGroup: {
            expressions: [
              { filter: { fieldName: 'eventName', stringFilter: { value: 'quote_request' } } },
              { filter: { fieldName: 'eventName', stringFilter: { value: 'phone_tap' } } },
              { filter: { fieldName: 'eventName', stringFilter: { value: 'generate_lead' } } },
              { filter: { fieldName: 'eventName', stringFilter: { value: 'contact' } } },
            ],
          },
        },
        limit: 20,
      }),
    ]);

    if (summaryData.error) {
      return res.status(400).json({ ok: false, error: summaryData.error.message });
    }

    // Summary
    const row = (summaryData.rows && summaryData.rows[0] && summaryData.rows[0].metricValues) || [];
    const summary = {
      sessions: parseInt(row[0]?.value || '0', 10),
      users: parseInt(row[1]?.value || '0', 10),
      pageviews: parseInt(row[2]?.value || '0', 10),
      bounceRate: parseFloat(row[3]?.value || '0'),
      avgDuration: parseFloat(row[4]?.value || '0'),
    };

    // Daily data for chart
    const daily = (dailyData.rows || []).map(r => ({
      date: r.dimensionValues[0].value,           // YYYYMMDD
      users: parseInt(r.metricValues[0].value, 10),
      sessions: parseInt(r.metricValues[1].value, 10),
    }));

    // Traffic sources
    const sources = (sourcesData.rows || []).map(r => ({
      channel: r.dimensionValues[0].value,
      sessions: parseInt(r.metricValues[0].value, 10),
    }));

    // Top pages
    const pages = (pagesData.rows || []).map(r => ({
      path: r.dimensionValues[0].value,
      views: parseInt(r.metricValues[0].value, 10),
      users: parseInt(r.metricValues[1].value, 10),
      avgTime: parseFloat(r.metricValues[2].value || '0'),
    }));

    // Conversion events
    const eventMap = {};
    (eventsData.rows || []).forEach(r => {
      eventMap[r.dimensionValues[0].value] = parseInt(r.metricValues[0].value, 10);
    });
    const conversions = {
      quoteRequests: (eventMap['quote_request'] || 0) + (eventMap['generate_lead'] || 0) + (eventMap['contact'] || 0),
      phoneTaps: eventMap['phone_tap'] || 0,
    };

    return res.status(200).json({ ok: true, summary, daily, sources, pages, conversions });
  } catch (e) {
    return res.status(500).json({ ok: false, error: 'Analytics request failed: ' + e.message });
  }
};
