// Data for the SEO · GEO · AEO dashboard (admin/seo.html). The shapes match the dashboard on the
// Kinetic Care Group sites, so the two admin areas work the same way; here every call goes through
// Sabra's own Google connection (lib/google-token.js) instead of a service account.
//   gscDash  -> api/search-console.js?dash=1   (Search Console: totals, daily, pages, queries, terms, opportunities, groups, sitemaps)
//   gaDash   -> api/analytics.js?dash=1        (GA4: totals, daily, channels, pages, events, landing pages, cities, AI assistants)
//   watchData-> api/search-console.js?keywords=1 (watched keywords, saved in site_store "watch_keywords")

const TZ = 'America/Denver';

// Searches tracked on their own in the Charts tab (Search Console regex, RE2 syntax)
const GROUPS = [
  { key: 'design', name: 'Interior design searches', re: '(interior|design|decorat|stag|furnish|remodel|renovat)' },
  { key: 'brand', name: 'Searches for Sabra & Co', re: '(sabra)' },
];
// Searches that name a place: Colorado Springs and the towns on the business profile
const LOCAL_RE = /\b(colorado springs|springs|monument|palmer lake|black forest|falcon|peyton|fountain|security|widefield|manitou|woodland park|castle rock|northgate|briargate|broadmoor|el paso county|near me|colorado|co\b)\b/i;

const back = (iso, n) => new Date(Date.parse(iso + 'T00:00:00Z') - n * 864e5).toISOString().slice(0, 10);
const yesterday = () => new Date(Date.now() - 864e5).toLocaleDateString('en-CA', { timeZone: TZ });
const isoDaysAgo = (n) => new Date(Date.now() - n * 864e5).toISOString().slice(0, 10);

async function gfetch(url, token, opts = {}) {
  const r = await fetch(url, { ...opts, headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', ...(opts.headers || {}) } });
  let j = null; try { j = await r.json(); } catch (e) {}
  if (!r.ok || (j && j.error)) {
    const err = new Error((j && j.error && (j.error.message || j.error)) || `Google answered ${r.status}`);
    err.status = r.status; throw err;
  }
  return j || {};
}

// Is a search about the page Google showed for it? Judged by the words in the page's address.
const STOP = new Set('a an and are as at be by can do does for from how i in is it its my of on or the to what when where which who why will with you your near me vs best html'.split(' '));
const stem = (w) => w.replace(/(ings|ing|ers|er|ies|es|s|ed)$/, '') || w;
const words = (t) => String(t).toLowerCase().split(/[^a-z0-9]+/).filter((w) => w && !STOP.has(w));
// words that say what kind of help is wanted, not what it is about: ignored when matching (same list as the dashboard's)
const MODS = new Set('interior design designer designers decorator decorators decorating decor services service company companies firm best top cheap affordable cost price help near colorado springs co much many get good'.split(' ').map(stem));
function onTopic(query, page) {
  const slug = new Set(words(page).map(stem));
  const t = [...new Set(words(query).map(stem).filter((w) => w.length > 1 && !MODS.has(w)))];
  if (slug.size < 2 || !t.length) return true; // the homepage, short addresses and searches with nothing specific in them: no way to tell
  const hit = t.filter((w) => slug.has(w)).length;
  return hit >= 2 || (hit >= 1 && t.length <= 4);
}

async function gscDash(token, site, { days = 28, end = null } = {}) {
  const endDate = end || yesterday(), startDate = back(endDate, days - 1);
  const prevEnd = back(endDate, days), prevStart = back(endDate, days * 2 - 1);
  const base = `https://searchconsole.googleapis.com/webmasters/v3/sites/${encodeURIComponent(site)}`;
  const q = (body) => gfetch(`${base}/searchAnalytics/query`, token, { method: 'POST', body: JSON.stringify({ dataState: 'all', ...body }) });
  const groupDaily = (re) => q({ startDate, endDate, dimensions: ['date'], rowLimit: 500, dimensionFilterGroups: [{ filters: [{ dimension: 'query', operator: 'includingRegex', expression: re }] }] }).catch(() => ({ rows: [] }));
  const groupQueries = (re) => q({ startDate, endDate, dimensions: ['query'], rowLimit: 25, dimensionFilterGroups: [{ filters: [{ dimension: 'query', operator: 'includingRegex', expression: re }] }] }).catch(() => ({ rows: [] }));
  const [totals, prev, daily, pages, queries, pageQuery, sitemaps, devices, prevQueries, ...grp] = await Promise.all([
    q({ startDate, endDate, dimensions: [] }),
    q({ startDate: prevStart, endDate: prevEnd, dimensions: [] }),
    q({ startDate, endDate, dimensions: ['date'], rowLimit: 500 }),
    q({ startDate, endDate, dimensions: ['page'], rowLimit: 100 }),
    q({ startDate, endDate, dimensions: ['query'], rowLimit: 1000 }),
    q({ startDate, endDate, dimensions: ['page', 'query'], rowLimit: 1000 }),
    gfetch(`${base}/sitemaps`, token).catch(() => ({ sitemap: [] })),
    q({ startDate, endDate, dimensions: ['device'] }),
    q({ startDate: prevStart, endDate: prevEnd, dimensions: ['query'], rowLimit: 1000 }).catch(() => ({ rows: [] })),
    ...GROUPS.flatMap((g) => [groupDaily(g.re), groupQueries(g.re)]),
  ]);
  const groups = GROUPS.map((g, i) => ({
    key: g.key, name: g.name, re: g.re,
    daily: (grp[i * 2].rows || []).map((r) => ({ date: r.keys[0], clicks: r.clicks, impressions: r.impressions, position: r.position })),
    queries: (grp[i * 2 + 1].rows || []).map((r) => ({ query: r.keys[0], clicks: r.clicks, impressions: r.impressions, position: r.position })),
  }));
  const sum = (r) => (r.rows && r.rows[0]) || { clicks: 0, impressions: 0, ctr: 0, position: 0 };
  // one row per page: www, http and the bare domain all count as the same page, and /index.html is the homepage
  const strip = (u) => (u.replace(/^https?:\/\/[^/]+/, '') || '/').replace(/^\/index\.html$/, '/');
  const merge = (rows, key) => { const m = new Map(); for (const r of rows) { const k = key(r); const c = m.get(k); if (!c) m.set(k, { ...r }); else { c.position = (c.position * c.impressions + r.position * r.impressions) / ((c.impressions + r.impressions) || 1); c.clicks += r.clicks; c.impressions += r.impressions; c.ctr = c.impressions ? c.clicks / c.impressions : 0; } } return [...m.values()]; };
  const pageRows = merge((pages.rows || []).map((r) => ({ page: strip(r.keys[0]), clicks: r.clicks, impressions: r.impressions, ctr: r.ctr, position: r.position })), (r) => r.page).sort((a, b) => b.impressions - a.impressions);
  const queryRows = (queries.rows || []).map((r) => ({ query: r.keys[0], clicks: r.clicks, impressions: r.impressions, ctr: r.ctr, position: r.position }));
  const pq = merge((pageQuery.rows || []).map((r) => ({ page: strip(r.keys[0]), query: r.keys[1], clicks: r.clicks, impressions: r.impressions, ctr: r.ctr, position: r.position })), (r) => r.page + '\n' + r.query);
  // Search terms: every query this period, with the period before and the page that shows most for it
  const prevQ = Object.fromEntries((prevQueries.rows || []).map((r) => [r.keys[0], r]));
  const topPage = {};
  for (const r of pq) if (!topPage[r.query] || r.impressions > topPage[r.query].impressions) topPage[r.query] = r;
  const terms = queryRows.map((r) => ({ ...r, prevPosition: prevQ[r.query] ? prevQ[r.query].position : null, prevImpressions: prevQ[r.query] ? prevQ[r.query].impressions : 0, prevClicks: prevQ[r.query] ? prevQ[r.query].clicks : 0, page: topPage[r.query] ? topPage[r.query].page : null }));
  // Opportunities. A small site has few impressions, so the thresholds are lower than on the KCG sites.
  const offImpr = {}, offClicks = {};
  for (const r of pq) if (!onTopic(r.query, r.page)) { offImpr[r.page] = (offImpr[r.page] || 0) + r.impressions; offClicks[r.page] = (offClicks[r.page] || 0) + r.clicks; }
  const strikingDistance = pq.filter((r) => r.position >= 5 && r.position <= 20 && r.impressions >= 5 && onTopic(r.query, r.page)).sort((a, b) => b.impressions - a.impressions).slice(0, 25);
  const lowCtr = pageRows.map((r) => { const imp = r.impressions - (offImpr[r.page] || 0), clk = r.clicks - (offClicks[r.page] || 0); return { ...r, impressions: imp, clicks: clk, ctr: imp > 0 ? clk / imp : 0, offTopicImpressions: offImpr[r.page] || 0 }; })
    .filter((r) => r.impressions >= 50 && r.position <= 10 && r.ctr < 0.03).sort((a, b) => b.impressions - a.impressions).slice(0, 15);
  const questions = queryRows.filter((r) => /^(how|what|why|when|does|do|is|can|should|which|where|who)\b/i.test(r.query)).slice(0, 25);
  const local = queryRows.filter((r) => LOCAL_RE.test(r.query)).slice(0, 25);
  return {
    configured: true, site, range: { startDate, endDate, days }, previousRange: { startDate: prevStart, endDate: prevEnd },
    totals: sum(totals), previous: sum(prev),
    // every day of the period, with zeros for days Google has no rows for, so the chart lines up with GA4
    daily: (() => { const by = Object.fromEntries((daily.rows || []).map((r) => [r.keys[0], r])); return Array.from({ length: days }, (_, i) => back(endDate, days - 1 - i)).map((d) => { const r = by[d]; return { date: d, clicks: r ? r.clicks : 0, impressions: r ? r.impressions : 0, ctr: r ? r.ctr : 0, position: r ? r.position : null }; }); })(),
    devices: (devices.rows || []).map((r) => ({ device: r.keys[0], clicks: r.clicks, impressions: r.impressions })),
    pages: pageRows, queries: queryRows.slice(0, 100), terms,
    opportunities: { strikingDistance, lowCtr, questions, local },
    groups,
    sitemaps: (sitemaps.sitemap || []).map((s) => ({ path: s.path, lastSubmitted: s.lastSubmitted, lastDownloaded: s.lastDownloaded, errors: +s.errors || 0, warnings: +s.warnings || 0, submitted: (s.contents || []).reduce((n, c) => n + (+c.submitted || 0), 0), indexed: (s.contents || []).reduce((n, c) => n + (+c.indexed || 0), 0) })),
  };
}

async function gaDash(token, propertyId, { days = 28, end = null } = {}) {
  const cur = end ? { startDate: back(end, days - 1), endDate: end } : { startDate: `${days}daysAgo`, endDate: 'yesterday' };
  const before = end ? { startDate: back(end, days * 2 - 1), endDate: back(end, days) } : { startDate: `${days * 2}daysAgo`, endDate: `${days + 1}daysAgo` };
  const url = `https://analyticsdata.googleapis.com/v1beta/properties/${propertyId}:runReport`;
  const run = (body, range) => gfetch(url, token, { method: 'POST', body: JSON.stringify({ dateRanges: [range || cur], ...body }) });
  const rows = (r, dims, mets) => (r.rows || []).map((row) => ({ ...Object.fromEntries(dims.map((d, i) => [d, row.dimensionValues[i].value])), ...Object.fromEntries(mets.map((m, i) => [m, +row.metricValues[i].value])) }));
  // Visits that arrive from AI assistants (GEO): a click on a link inside ChatGPT, Perplexity, Gemini, Copilot, Claude and so on
  const AI = { filter: { fieldName: 'sessionSource', stringFilter: { matchType: 'PARTIAL_REGEXP', value: 'chatgpt|openai|perplexity|gemini|copilot|claude|anthropic|deepseek|grok|meta\\.ai|you\\.com|phind', caseSensitive: false } } };
  const none = { rows: [] }; // the chart extras must never break the main report
  const T = [{ name: 'totalUsers' }, { name: 'sessions' }, { name: 'engagementRate' }, { name: 'keyEvents' }, { name: 'averageSessionDuration' }];
  const [totals, prev, daily, channels, pages, events, landing, cities, dailyChannels, aiSources, aiDaily, aiLanding] = await Promise.all([
    run({ metrics: T }),
    run({ metrics: T }, before),
    run({ dimensions: [{ name: 'date' }], metrics: [{ name: 'sessions' }, { name: 'totalUsers' }], orderBys: [{ dimension: { dimensionName: 'date' } }] }),
    run({ dimensions: [{ name: 'sessionDefaultChannelGroup' }], metrics: [{ name: 'sessions' }, { name: 'keyEvents' }], orderBys: [{ metric: { metricName: 'sessions' }, desc: true }] }),
    run({ dimensions: [{ name: 'pagePath' }], metrics: [{ name: 'screenPageViews' }, { name: 'totalUsers' }, { name: 'averageSessionDuration' }], orderBys: [{ metric: { metricName: 'screenPageViews' }, desc: true }], limit: 50 }),
    run({ dimensions: [{ name: 'eventName' }], metrics: [{ name: 'eventCount' }], orderBys: [{ metric: { metricName: 'eventCount' }, desc: true }], limit: 30 }),
    run({ dimensions: [{ name: 'landingPage' }], metrics: [{ name: 'sessions' }, { name: 'keyEvents' }], orderBys: [{ metric: { metricName: 'sessions' }, desc: true }], limit: 25 }),
    run({ dimensions: [{ name: 'city' }], metrics: [{ name: 'sessions' }], orderBys: [{ metric: { metricName: 'sessions' }, desc: true }], limit: 15 }),
    run({ dimensions: [{ name: 'date' }, { name: 'sessionDefaultChannelGroup' }], metrics: [{ name: 'sessions' }], limit: 5000 }).catch(() => none),
    run({ dimensions: [{ name: 'sessionSource' }], metrics: [{ name: 'sessions' }], dimensionFilter: AI, orderBys: [{ metric: { metricName: 'sessions' }, desc: true }], limit: 20 }).catch(() => none),
    run({ dimensions: [{ name: 'date' }], metrics: [{ name: 'sessions' }], dimensionFilter: AI, orderBys: [{ dimension: { dimensionName: 'date' } }] }).catch(() => none),
    run({ dimensions: [{ name: 'landingPage' }], metrics: [{ name: 'sessions' }], dimensionFilter: AI, orderBys: [{ metric: { metricName: 'sessions' }, desc: true }], limit: 10 }).catch(() => none),
  ]);
  const t = (r) => { const m = (r.rows && r.rows[0] && r.rows[0].metricValues) || []; const v = (i) => +(m[i] && m[i].value) || 0; return { users: v(0), sessions: v(1), engagementRate: v(2), conversions: v(3), avgSessionSec: v(4) }; };
  const home = (p) => (p === '/index.html' ? '/' : p);
  return {
    configured: true, days, range: cur, previousRange: before, totals: t(totals), previous: t(prev),
    daily: rows(daily, ['date'], ['sessions', 'users']),
    channels: rows(channels, ['channel'], ['sessions', 'conversions']),
    pages: rows(pages, ['path'], ['views', 'users', 'avgSessionSec']).map((r) => ({ ...r, path: home(r.path) })),
    events: rows(events, ['event'], ['count']),
    landing: rows(landing, ['path'], ['sessions', 'conversions']).map((r) => ({ ...r, path: home(r.path) })),
    cities: rows(cities, ['city'], ['sessions']).filter((r) => r.city && r.city !== '(not set)'),
    dailyChannels: rows(dailyChannels, ['date', 'channel'], ['sessions']),
    aiSources: rows(aiSources, ['source'], ['sessions']),
    aiDaily: rows(aiDaily, ['date'], ['sessions']),
    aiLanding: rows(aiLanding, ['path'], ['sessions']).filter((r) => r.path && r.path !== '(not set)').map((r) => ({ ...r, path: home(r.path) })),
  };
}

// Watched keywords: every Google search that contains the keyword, this period and the one before
const cleanTerm = (t) => String(t || '').toLowerCase().replace(/\s+/g, ' ').trim().slice(0, 80);
async function watchData(token, site, keywords, { days = 28 } = {}) {
  const endDate = isoDaysAgo(2), startDate = isoDaysAgo(days + 1), prevStart = isoDaysAgo(days * 2 + 1), prevEnd = isoDaysAgo(days + 2);
  const url = `https://searchconsole.googleapis.com/webmasters/v3/sites/${encodeURIComponent(site)}/searchAnalytics/query`;
  const q = (body) => gfetch(url, token, { method: 'POST', body: JSON.stringify(body) }).catch(() => ({ rows: [] }));
  const sum = (r) => { const x = r.rows && r.rows[0]; return x ? { clicks: x.clicks, impressions: x.impressions, ctr: x.ctr, position: x.position } : null; };
  const out = await Promise.all(keywords.map(async (k) => {
    const f = [{ filters: [{ dimension: 'query', operator: 'contains', expression: k.term }] }];
    const [now, prev, daily, top] = await Promise.all([
      q({ startDate, endDate, dimensions: [], dimensionFilterGroups: f }),
      q({ startDate: prevStart, endDate: prevEnd, dimensions: [], dimensionFilterGroups: f }),
      q({ startDate, endDate, dimensions: ['date'], rowLimit: 500, dimensionFilterGroups: f }),
      q({ startDate, endDate, dimensions: ['query'], rowLimit: 5, dimensionFilterGroups: f }),
    ]);
    return { ...k, now: sum(now), prev: sum(prev),
      daily: (daily.rows || []).map((r) => ({ date: r.keys[0], position: r.position, impressions: r.impressions })),
      top: (top.rows || []).map((r) => ({ query: r.keys[0], impressions: r.impressions, position: r.position })) };
  }));
  return { configured: true, range: { startDate, endDate, days }, keywords: out };
}

module.exports = { gscDash, gaDash, watchData, cleanTerm, GROUPS, LOCAL_RE, onTopic };
