// Competitor tracking for sabraandcompany.com, without a paid SEO data source.
//
// Each snapshot records, for every competitor:
//   - what their site shows: blog post count, review schema, FAQ schema, llms.txt,
//     Google rating/review count when the site publishes it in schema, page weight
//   - from our Search Console: for the searches we appear in, whether they rank
//     above us ("beat us on") and in the top 3 (Google only tells us about pages
//     that appear alongside ours, so this is a view through our own results)
//
// Snapshots are taken by the Monday report (api/weekly-report.js) and stored in
// Supabase (site_competitors) through lib/site-store.js.

const COMPETITORS = [
  { name: 'Turk Interiors', domain: 'turkinteriors.com', type: 'Design studio' },
  { name: 'Speas Interior Design', domain: 'speasinteriordesign.com', type: 'Design studio' },
  { name: 'Senger Design Group', domain: 'sengerdesigngroup.com', type: 'Design studio' },
  { name: 'Wall 2 Wall Interiors', domain: 'wall2wallinteriorsllc.com', type: 'Design studio' },
  { name: 'Design At Play', domain: 'designatplay.com', type: 'Design studio' },
  { name: 'Julie Kay Design Studio', domain: 'juliekaydesignstudio.com', type: 'Design studio' },
  { name: 'Seasons Interiors', domain: 'seasonsinteriors.com', type: 'Design studio' },
  { name: 'Hill Interiors', domain: 'hillinteriorsllc.com', type: 'Design studio' },
  { name: 'Saltzgiver Designs', domain: 'saltzgiverdesigns.com', type: 'Design studio' },
  { name: 'Fringe Benefits Custom Interiors', domain: 'fringebenefitsinteriors.com', type: 'Design studio' },
  { name: 'Angela Anderson Interiors', domain: 'angelaandersoninteriors.com', type: 'Design studio' },
  { name: 'Interiors by Bethany', domain: 'interiorsbybethany.com', type: 'Design studio' },
  { name: 'Rae Interiors', domain: 'raeinteriorsco.com', type: 'Design studio' },
  { name: 'Rich Schell Interiors', domain: 'richschellinteriors.com', type: 'Design studio' },
  { name: 'Urban Design District', domain: 'urbandesigndistrict.com', type: 'Design studio' },
  { name: 'Houzz', domain: 'houzz.com', type: 'Directory' },
  { name: 'Decorilla', domain: 'decorilla.com', type: 'Online design' },
  { name: 'Thumbtack', domain: 'thumbtack.com', type: 'Directory' },
];

async function fetchText(url, ms = 12000) {
  const ac = new AbortController();
  const t = setTimeout(() => ac.abort(), ms);
  try {
    const r = await fetch(url, { headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36', 'Accept': 'text/html,application/xhtml+xml,*/*;q=0.8', 'Accept-Language': 'en-US,en;q=0.9' }, signal: ac.signal, redirect: 'follow' });
    if (!r.ok) return { status: r.status, text: '' };
    return { status: r.status, text: await r.text(), url: r.url, contentType: r.headers.get('content-type') || '' };
  } catch (e) { return { status: 0, text: '', error: e.message }; }
  finally { clearTimeout(t); }
}

function ldBlocks(html) {
  const out = [];
  html.replace(/<script[^>]+application\/ld\+json[^>]*>([\s\S]*?)<\/script>/gi, (_, body) => {
    try { const j = JSON.parse(body.trim()); (Array.isArray(j) ? j : [j]).forEach(o => out.push(o)); } catch (e) {}
    return '';
  });
  // flatten @graph
  const flat = [];
  out.forEach(o => { if (o && o['@graph']) flat.push(...o['@graph']); else flat.push(o); });
  return flat.filter(Boolean);
}
const typesOf = o => [].concat(o['@type'] || []).map(String);

async function inspectSite(c) {
  const home = await fetchText(`https://${c.domain}/`);
  const html = home.text || '';
  const ld = ldBlocks(html);
  const agg = ld.map(o => o.aggregateRating).find(Boolean);
  const out = {
    reachable: home.status > 0 && home.status < 400,
    status: home.status,
    weightKb: Math.round(Buffer.byteLength(html, 'utf8') / 1024),
    title: (html.match(/<title[^>]*>([^<]*)<\/title>/i) || [])[1]?.trim().slice(0, 120) || '',
    hasLocalBusiness: ld.some(o => typesOf(o).some(t => /LocalBusiness|Organization|InteriorDesign|ProfessionalService|HomeAndConstructionBusiness/i.test(t))),
    hasFaq: ld.some(o => typesOf(o).includes('FAQPage')),
    hasReviews: !!agg,
    rating: agg ? Number(agg.ratingValue) || null : null,
    reviewCount: agg ? Number(agg.reviewCount || agg.ratingCount) || null : null,
    mentionsSprings: /colorado\s+springs/i.test(html),
  };
  // llms.txt and a rough blog post count from the sitemap
  const [llms, sm] = await Promise.all([fetchText(`https://${c.domain}/llms.txt`, 8000), fetchText(`https://${c.domain}/sitemap.xml`, 10000)]);
  const ct = (llms.contentType || '').toLowerCase();
  out.hasLlms = llms.status === 200 && (llms.text || '').trim().length > 40 && !/<(!doctype|html|head|body)/i.test(llms.text) && !/json|javascript/.test(ct) && /^#\s*\S|^>\s|\n#\s*\S/m.test(llms.text);
  let urls = [];
  (sm.text || '').replace(/<loc>\s*([^<\s]+)\s*<\/loc>/g, (_, u) => { urls.push(u); });
  // a sitemap index: follow up to 3 children
  const children = urls.filter(u => /sitemap[^/]*\.xml$/i.test(u)).slice(0, 3);
  if (children.length && urls.length === children.length) {
    urls = [];
    for (const u of children) { const t = await fetchText(u, 10000); (t.text || '').replace(/<loc>\s*([^<\s]+)\s*<\/loc>/g, (_, x) => { urls.push(x); }); }
  }
  out.sitemapPages = urls.length || null;
  out.blogPosts = urls.length ? urls.filter(u => /\/(blog|journal|post|article|news|insights|stories)s?\//i.test(u) || /\/\d{4}\/\d{2}\//.test(u)).length : null;
  return out;
}

// Ranking check. Search Console only reports our own pages, so to see who sits above
// us we look up each of our top queries. Search engines block lookups from Vercel's
// servers, so the check uses SerpApi (real Google results for Colorado Springs, free
// plan 250 searches a month) when a key is saved as site_store "serp_key". Without a
// key it falls back to Bing and DuckDuckGo, which usually return nothing. If every
// lookup comes back empty, the snapshot says so instead of recording zeros.
async function serpApiTop10(query, key) {
  const url = 'https://serpapi.com/search.json?engine=google&google_domain=google.com&gl=us&hl=en&num=10'
    + '&location=' + encodeURIComponent('Colorado Springs, Colorado, United States')
    + '&q=' + encodeURIComponent(query) + '&api_key=' + encodeURIComponent(key);
  const ac = new AbortController();
  const t = setTimeout(() => ac.abort(), 20000);
  try {
    const r = await fetch(url, { signal: ac.signal });
    let j = null; try { j = await r.json(); } catch (e) {}
    if (!r.ok || !j || j.error) {
      const msg = (j && j.error) || ('SerpApi answered ' + r.status);
      return { top: [], error: /no results/i.test(msg) ? null : msg };
    }
    const hosts = [];
    (j.organic_results || []).forEach(o => {
      try { const h = new URL(o.link).hostname.replace(/^www\./, ''); if (!hosts.includes(h)) hosts.push(h); } catch (e) {}
    });
    return { top: hosts.slice(0, 10), error: null };
  } catch (e) { return { top: [], error: e.name === 'AbortError' ? 'SerpApi took too long to answer' : e.message }; }
  finally { clearTimeout(t); }
}

async function scrapeTop10(query) {
  const q = encodeURIComponent(query + ' Colorado Springs');
  const sources = [
    { url: `https://www.bing.com/search?q=${q}&count=10&setlang=en&cc=US`, re: /<li class="b_algo"[\s\S]*?<a[^>]+href="(https?:\/\/[^"]+)"/g },
    { url: `https://html.duckduckgo.com/html/?q=${q}`, re: /class="result__a"[^>]*href="([^"]+)"/g },
    { url: `https://lite.duckduckgo.com/lite/?q=${q}`, re: /<a[^>]+class="result-link"[^>]+href="([^"]+)"/g },
  ];
  for (const src of sources) {
    const r = await fetchText(src.url, 12000);
    const hosts = [];
    let m;
    while ((m = src.re.exec(r.text || '')) !== null) {
      try {
        let u = m[1];
        const dd = u.match(/uddg=([^&]+)/); if (dd) u = decodeURIComponent(dd[1]);
        const h = new URL(u).hostname.replace(/^www\./, '');
        if (/bing\.com|duckduckgo\.com|microsoft\.com/.test(h)) continue;
        if (!hosts.includes(h)) hosts.push(h);
      } catch (e) {}
    }
    if (hosts.length >= 3) return hosts.slice(0, 10);
  }
  return [];
}

// Returns { top: [hosts], source, error }.
async function serpTop10(query, key) {
  if (key) {
    const r = await serpApiTop10(query, key);
    return { top: r.top, source: 'serpapi', error: r.error };
  }
  return { top: await scrapeTop10(query), source: 'scrape', error: null };
}

async function takeSnapshot({ ourQueries = [], serpKey = '' } = {}) {
  const t0 = Date.now();
  const qs = ourQueries.slice(0, 10);
  // sites and search lookups all at once; lookups are spaced a little so we are not rate limited
  const [sites, serps] = await Promise.all([
    Promise.all(COMPETITORS.map(async c => ({ ...c, site: await inspectSite(c) }))),
    Promise.all(qs.map((q, i) => new Promise(r => setTimeout(r, i * (serpKey ? 150 : 700))).then(() => serpTop10(q.query, serpKey)).then(r => ({ query: q.query, impressions: q.impressions, ourPosition: q.position, top: r.top, source: r.source, error: r.error })))),
  ]);
  const serpOk = serps.some(r => r.top.length > 0);
  const serpError = (serps.find(r => r.error) || {}).error || null;
  const debug = { ms: Date.now() - t0, serpOk, serpSource: serpKey ? 'serpapi' : 'scrape', serpError, serpHits: serps.map(r => r.top.length), unreachable: sites.filter(x => !x.site.reachable).map(x => x.domain) };
  serps.forEach(r => { delete r.source; delete r.error; });
  const us = 'sabraandcompany.com';
  sites.forEach(s => {
    let beat = 0, top3 = 0, appear = 0;
    serps.forEach(r => {
      const i = r.top.findIndex(h => h === s.domain || h.endsWith('.' + s.domain));
      const ours = r.top.indexOf(us);
      if (i > -1) { appear++; if (i < 3) top3++; if (ours === -1 || i < ours) beat++; }
    });
    s.serp = { appear, top3, beat, of: serps.length };
    // threat 0-100: mostly how often they sit above us, plus a little for site strength
    const strength = (s.site.hasReviews ? 10 : 0) + (s.site.hasFaq ? 5 : 0) + (s.site.hasLlms ? 5 : 0) + Math.min(10, (s.site.blogPosts || 0) / 3);
    s.threat = serpOk ? Math.min(100, Math.round(beat / serps.length * 70 + strength)) : Math.round(strength);
    if (!serpOk) s.serp = null;
  });
  sites.sort((a, b) => b.threat - a.threat);
  return { takenAt: new Date().toISOString(), us, serpOk, serpSource: debug.serpSource, serpError, debug, queries: serps, competitors: sites };
}

module.exports = { COMPETITORS, takeSnapshot, inspectSite, serpTop10 };
