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

// Site checks only. Search engines block ranking lookups from Vercel's servers and Sabra does not want a paid or
// sign-up service for it, so who ranks above us is not checked. Our own positions come from Search Console.
async function takeSnapshot({ ourQueries = [] } = {}) {
  const t0 = Date.now();
  const sites = await Promise.all(COMPETITORS.map(async c => ({ ...c, site: await inspectSite(c) })));
  sites.forEach(s => {
    s.serp = null;
    // site strength, 0 to 30 (saved as "threat", the name older snapshots use)
    s.threat = Math.round((s.site.hasReviews ? 10 : 0) + (s.site.hasFaq ? 5 : 0) + (s.site.hasLlms ? 5 : 0) + Math.min(10, (s.site.blogPosts || 0) / 3));
  });
  sites.sort((a, b) => b.threat - a.threat);
  const queries = ourQueries.slice(0, 10).map(q => ({ query: q.query, impressions: q.impressions, ourPosition: q.position, top: [] }));
  return { takenAt: new Date().toISOString(), us: 'sabraandcompany.com', queries, competitors: sites,
    debug: { ms: Date.now() - t0, unreachable: sites.filter(x => !x.site.reachable).map(x => x.domain) } };
}

module.exports = { COMPETITORS, takeSnapshot, inspectSite };
