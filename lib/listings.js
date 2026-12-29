/**
 * Get Listed (/admin/listings.html): places to list the business so more sites link to it, who did what, and whether each
 * listing's link is really there. No paid data: the server opens each listing page itself and looks for a link to our
 * site, and notes whether it is followed or marked nofollow / ugc / sponsored. Ratings are typed in by hand from Ahrefs' free checker.
 * The site list, the listing kit and the site's name and address come from lib/listing-sites.js.
 *
 * Saved ENCRYPTED (it holds account logins and notes) with a key derived from the server's own secret. Inside:
 *   { sites: { "<id>": { status, listingUrl, login, signInUrl, passwordWhere, notes, laterUntil, rating, ratingDate, ratingBy,
 *                        sentAt, liveAt, check, history } },   rating = the site's own Domain Rating, 0 to 100
 *     custom: [ sites added on the page ], kit: { businessName, ... }, dr: [ { date, value, by } ], lastCheck: "<iso>" }
 * In the site list, purpose: 'visibility' marks listings that help people find us but aren't links that raise the rating, and
 * handCheck: true marks sites that hide their pages from automatic checks. Neither kind is ever opened from here.
 * Never a password: "passwordWhere" says where the password is kept.
 *
 * Same design as the Get Listed screen in the ATI Products admin (lib/listings.js there).
 */
const crypto = require('crypto');
const { US, SITES, FIELDS, TYPES, KIT_DEFAULTS } = require('./listing-sites');

const STATUSES = ['todo', 'sent', 'live', 'later', 'skipped'];
const EDITABLE = ['status', 'listingUrl', 'login', 'signInUrl', 'passwordWhere', 'notes', 'laterUntil', 'rating'];
const HISTORY_MAX = 40;
const MANY_PAGES = /(^|\.)(google|facebook|linkedin|instagram|youtube|reddit|medium|substack|wordpress|squarespace|wixsite|meetup|eventbrite)\.com$/;
const OUR_HOST = US.host;
const UA = `${US.agent}/1.0 (+${US.url})`;

// ---------- encryption ----------

function fileKey(secret) {
  if (!secret) throw new Error('The server secret is not set in Vercel.');
  return Buffer.from(crypto.hkdfSync('sha256', secret, 'admin-listings', 'listings-file-v1', 32));
}
function seal(obj, secret) {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', fileKey(secret), iv);
  const data = Buffer.concat([c.update(JSON.stringify(obj), 'utf8'), c.final()]);
  return { about: 'Encrypted Get Listed data from the website admin. Do not edit by hand.', v: 1, iv: iv.toString('base64'), tag: c.getAuthTag().toString('base64'), data: data.toString('base64') };
}
function unseal(box, secret) {
  if (!box || !box.data) return {};
  try {
    const d = crypto.createDecipheriv('aes-256-gcm', fileKey(secret), Buffer.from(box.iv, 'base64'));
    d.setAuthTag(Buffer.from(box.tag, 'base64'));
    return JSON.parse(Buffer.concat([d.update(Buffer.from(box.data, 'base64')), d.final()]).toString('utf8'));
  } catch (e) {
    const err = new Error('The Get Listed data can’t be unlocked. This happens if the server secret in Vercel was changed; put the old one back.');
    err.status = 500; err.expose = true; throw err;
  }
}

// ---------- helpers ----------

function bad(msg) { const e = new Error(msg); e.status = 400; e.expose = true; return e; }
function clean(v, max) { return String(v == null ? '' : v).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '').trim().slice(0, max || 500); }
function cleanUrl(v) {
  const s = clean(v, 600);
  if (!s) return '';
  let u;
  try { u = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(s) ? s : 'https://' + s); } catch (e) { throw bad('That doesn’t look like a web address.'); }
  if (!/^https?:$/.test(u.protocol)) throw bad('Use a web address that starts with https://');
  // The server opens these addresses, so only public site names: no IP addresses, no internal names, no odd ports.
  const h = u.hostname.toLowerCase();
  if (!/^[a-z0-9.-]+\.[a-z][a-z0-9-]*[a-z]$/.test(h) || /\.(local|localhost|internal|lan|home|test)$/.test(h) || u.port || u.username) throw bad('Use the listing’s public web address.');
  return u.toString();
}
const canCheck = (s) => !s.handCheck && s.purpose !== 'visibility';
const lastTry = (st) => (st.check && (st.check.tried || st.check.at)) || '';
function hostOf(u) { try { return new URL(u).hostname.replace(/^www\./, '').toLowerCase(); } catch (e) { return ''; } }
const isDate = (d) => /^\d{4}-\d{2}-\d{2}$/.test(d);
// A Domain Rating typed in by hand: a whole number from 0 to 100, or empty.
function cleanRating(v) {
  const t = clean(v, 8);
  if (t === '') return '';
  const n = Number(t);
  if (!isFinite(n) || n < 0 || n > 100) throw bad('Domain Rating is a number from 0 to 100.');
  return String(Math.round(n));
}
// The date where the person is (the page sends it), as long as it's about now. The server's own clock runs on UTC.
function dayOf(v) {
  const t = clean(v, 10), now = Date.now();
  return isDate(t) && Math.abs(Date.parse(t + 'T12:00:00Z') - now) < 36 * 36e5 ? t : new Date(now).toISOString().slice(0, 10);
}
const nameOf = (user) => (user && (user.name || user.login || user.sub)) || 'Someone';
// A password pasted by mistake into a field meant for "where it's kept".
function looksLikePassword(v) { return /(password|pwd|pass)\s*[:=]\s*\S+/i.test(v); }

function catalog(state) { return SITES.concat(state.custom.map((c) => Object.assign({ custom: true, asks: US.customAsks }, c))); }
function entry(state, id) { if (!state.sites[id]) state.sites[id] = { status: 'todo', history: [] }; return state.sites[id]; }
function log(site, by, action, changes) {
  site.history = [{ at: new Date().toISOString(), by, action, changes: changes || null }].concat(site.history || []).slice(0, HISTORY_MAX);
}
function normalize(d) {
  d = d && typeof d === 'object' ? d : {};
  const s = { sites: d.sites || {}, custom: Array.isArray(d.custom) ? d.custom : [], kit: Object.assign({}, KIT_DEFAULTS, d.kit || {}), dr: Array.isArray(d.dr) ? d.dr : [], lastCheck: d.lastCheck || null };
  // Listings we already know about: their page is filled in, and ones already up start as live.
  SITES.forEach((c) => {
    if (!s.sites[c.id] && (c.listingUrl || c.already)) s.sites[c.id] = { status: c.already ? 'live' : 'todo', history: [] };
    if (c.listingUrl && s.sites[c.id].listingUrl === undefined) s.sites[c.id].listingUrl = c.listingUrl;
  });
  return s;
}
// Only what someone (or the daily check) touched is saved, so later changes to the starting list still come through.
function slim(s) {
  const sites = {};
  Object.keys(s.sites).forEach((id) => { const x = s.sites[id]; if ((x.history || []).length || x.check) sites[id] = x; });
  const kit = {};
  Object.keys(s.kit).forEach((k) => { if (s.kit[k] !== KIT_DEFAULTS[k]) kit[k] = s.kit[k]; });
  return Object.assign({}, s, { sites, kit });
}

// ---------- the link check ----------

async function fetchPage(url) {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), 15000);
  try {
    let at = url, res;
    for (let hop = 0; hop < 6; hop++) {
      res = await fetch(at, { signal: ctl.signal, redirect: 'manual', headers: { 'User-Agent': UA, Accept: 'text/html,application/xhtml+xml' } });
      const next = res.status >= 300 && res.status < 400 && res.headers.get('location');
      if (!next) break;
      at = cleanUrl(new URL(next, at).toString()); // each hop must be a public address too
    }
    const type = res.headers.get('content-type') || '';
    const text = /html|xml|text/i.test(type) ? (await res.text()).slice(0, 3000000) : '';
    return { status: res.status, url: at, text, robots: res.headers.get('x-robots-tag') || '' };
  } catch (e) {
    return { status: 0, error: e.name === 'AbortError' ? 'took too long to answer' : e.message };
  } finally { clearTimeout(t); }
}
function attr(tag, name) {
  const m = tag.match(new RegExp('\\s' + name + '\\s*=\\s*("([^"]*)"|\'([^\']*)\'|([^\\s>]+))', 'i'));
  return m ? (m[2] != null ? m[2] : m[3] != null ? m[3] : m[4]) : null;
}
/** Links to our site in a page's HTML, and whether each one counts. */
function linksIn(html, pageUrl) {
  const out = [];
  const re = /<a\b[^>]*>/gi;
  let m;
  while ((m = re.exec(html))) {
    const href = attr(m[0], 'href');
    if (!href) continue;
    let u;
    try { u = new URL(href.replace(/&amp;/g, '&'), pageUrl); } catch (e) { continue; }
    const h = u.hostname.replace(/^www\./, '').toLowerCase();
    if (h !== OUR_HOST && !h.endsWith('.' + OUR_HOST)) continue;
    const rel = (attr(m[0], 'rel') || '').toLowerCase().split(/\s+/).filter(Boolean);
    out.push({ href: u.toString(), rel: rel.filter((r) => ['nofollow', 'ugc', 'sponsored'].indexOf(r) > -1) });
  }
  return out;
}
function analyse(page, url) {
  const at = new Date().toISOString();
  if (!page.status) return { at, result: 'blocked', detail: `The site didn’t answer (${page.error || 'no response'}). Check it by hand.` };
  if (page.status === 404 || page.status === 410) return { at, result: 'gone', status: page.status, detail: 'The listing page isn’t there any more (not found).' };
  if (page.status >= 300) return { at, result: 'blocked', status: page.status, detail: `The site turned the check away (${page.status}). Many directories block automatic checks; open it and look by hand.` };
  const html = (page.text || '').replace(/<!--[\s\S]*?-->/g, '');
  const meta = (html.match(/<meta[^>]+name\s*=\s*["']?robots["']?[^>]*>/gi) || []).map((t) => (attr(t, 'content') || '').toLowerCase()).join(',') + ',' + String(page.robots).toLowerCase();
  const pageNofollow = /nofollow|\bnone\b/.test(meta);
  const noindex = /noindex|\bnone\b/.test(meta);
  const links = linksIn(html, page.url || url);
  // Our address is on the page, but not as a link in the HTML (an email address at our domain doesn't count).
  if (!links.length && new RegExp('(^|[^@a-z0-9.-])(www\\.)?' + OUR_HOST.replace(/\./g, '\\.') + '(?![a-z0-9-]|\\.[a-z])', 'i').test(html)) {
    return { at, result: 'listed', status: page.status, noindex,
      detail: 'Our website is on the page, but the site builds its links with code, so the check can’t tell whether the link is followed.' };
  }
  if (!links.length) {
    return { at, result: 'missing', status: page.status, noindex,
      detail: `No link to ${OUR_HOST} in the page’s HTML. It may not be live yet, or the site may add it with JavaScript; open the page to look.` };
  }
  const followed = links.filter((l) => !l.rel.length);
  const result = followed.length && !pageNofollow ? 'followed' : 'nofollow';
  const rels = Array.from(new Set([].concat.apply([], links.map((l) => l.rel)).concat(pageNofollow ? ['page set to nofollow'] : [])));
  return { at, result, status: page.status, noindex, links: links.length, href: (followed[0] || links[0]).href, rel: rels,
    detail: result === 'followed' ? `Links to us${links.length > 1 ? ` (${links.length} links)` : ''} and the link is followed.`
      : pageNofollow ? 'Links to us, but the whole page is set to nofollow.' : `Links to us, but the link is marked ${rels.join(', ')}.` };
}
/** One Get Listed list. `store` = { read(): box|null, update(fn(box) => box, message) }; `secret` unlocks it. */
function listings(store, secret) {
  const read = async () => normalize(unseal(await store.read(), secret));
  const update = async (fn, message) => {
    let out;
    await store.update((box) => { const s = normalize(unseal(box, secret)); fn(s); out = s; return seal(slim(s), secret); }, message);
    return out;
  };

  async function view() {
    const s = await read();
    return { us: { name: US.name, host: OUR_HOST, url: US.url }, types: TYPES, catalog: catalog(s), fields: FIELDS, state: s.sites, kit: s.kit, dr: s.dr, lastCheck: s.lastCheck };
  }

  async function updateSite(body, user) {
    const id = clean(body.id, 60), patch = body.patch || {}, by = nameOf(user);
    const s = await update((state) => {
      if (!catalog(state).some((x) => x.id === id)) throw bad('That site isn’t on the list.');
      const site = entry(state, id), changes = {};
      EDITABLE.forEach((k) => {
        if (!(k in patch)) return;
        let v = patch[k];
        if (k === 'status') { v = clean(v, 20); if (STATUSES.indexOf(v) < 0) throw bad('Unknown status.'); }
        else if (k === 'listingUrl' || k === 'signInUrl') v = cleanUrl(v);
        else if (k === 'laterUntil') { v = clean(v, 10); if (v && !isDate(v)) throw bad('Use a date like 2027-01-15.'); }
        else if (k === 'rating') v = cleanRating(v);
        else v = clean(v, k === 'notes' ? 2000 : 200);
        if (k !== 'status' && k !== 'laterUntil' && looksLikePassword(v)) throw bad('That looks like a password. Write where it’s kept (for example “office password manager”), never the password itself.');
        if ((site[k] || '') !== v) { changes[k] = [site[k] || '', v]; site[k] = v; }
      });
      const now = new Date().toISOString();
      if (patch.seen === true) {
        // Someone opened the listing and saw our website link on it.
        if (!site.listingUrl) throw bad('Add the link to our listing first.');
        site.check = { at: now, result: 'seen', by, detail: `${by} opened the listing and saw our website link.` };
        if (site.status !== 'live') { changes.status = [site.status, 'live']; site.status = 'live'; site.laterUntil = ''; }
        if (!site.liveAt) site.liveAt = now;
        log(site, by, 'saw our link on the listing', Object.keys(changes).length ? changes : null);
        return;
      }
      // Rechecked and the number is the same: keep it, but restart its clock.
      if (!changes.rating && patch.ratingChecked && site.rating) {
        site.ratingDate = dayOf(patch.today); site.ratingBy = by;
        log(site, by, `rechecked the Domain Rating: still ${site.rating}`, null);
      }
      if (!Object.keys(changes).length) return;
      if (changes.status) {
        if (site.status === 'sent' && !site.sentAt) site.sentAt = now;
        if (site.status === 'live' && !site.liveAt) site.liveAt = now;
        if (site.status !== 'later' && site.laterUntil) { changes.laterUntil = [site.laterUntil, '']; site.laterUntil = ''; }
      }
      if (changes.listingUrl) site.check = null;
      if (changes.rating) { site.ratingDate = site.rating === '' ? '' : dayOf(patch.today); site.ratingBy = site.rating === '' ? '' : by; }
      const only = Object.keys(changes);
      const action = only.length === 1 && only[0] === 'rating' ? (site.rating === '' ? 'cleared the Domain Rating' : `set the Domain Rating to ${site.rating}`) : changes.status ? { sent: 'sent it in', live: 'marked it live', later: 'parked it for later', skipped: 'skipped it', todo: 'moved it back to the to-do list' }[site.status] : 'updated the details';
      log(site, by, action, changes);
    }, `Get Listed: ${id}`);
    return { site: s.sites[id] };
  }

  async function saveKit(body, user) {
    const s = await update((state) => {
      const kit = body.kit || {};
      FIELDS.forEach(([k]) => {
        if (k === 'address' || !(k in kit)) return;
        let v = clean(kit[k], k === 'fullDesc' ? 3000 : k === 'shortDesc' ? 400 : 300);
        if ((k === 'website' || k === 'logo') && v) v = cleanUrl(v);
        state.kit[k] = v;
      });
      state.kit.updatedBy = nameOf(user); state.kit.updatedAt = new Date().toISOString();
    }, 'Get Listed: listing kit');
    return { kit: s.kit };
  }

  async function saveDr(body, user) {
    const value = Number(body.value);
    if (body.value === '' || body.value == null || !isFinite(value) || value < 0 || value > 100) throw bad('Domain Rating is a number from 0 to 100.');
    const date = clean(body.date, 10) || new Date().toISOString().slice(0, 10);
    if (!isDate(date)) throw bad('Use a date like 2027-01-15.');
    const s = await update((state) => {
      state.dr = state.dr.filter((x) => x.date !== date).concat([{ date, value: Math.round(value * 10) / 10, by: nameOf(user) }]).sort((a, b) => (a.date < b.date ? -1 : 1)).slice(-120);
    }, 'Get Listed: Domain Rating');
    return { dr: s.dr };
  }

  async function addSite(body, user) {
    const x = body.site || {}, name = clean(x.name, 80), by = nameOf(user);
    if (!name) throw bad('Give the site a name.');
    const start = cleanUrl(x.start);
    if (!start) throw bad('Add the page where the listing starts.');
    const site = {
      id: 'c-' + crypto.randomBytes(4).toString('hex'), name, domain: hostOf(start), start,
      type: TYPES.indexOf(x.type) > -1 ? x.type : TYPES[0],
      effort: ['easy', 'medium', 'hard'].indexOf(x.effort) > -1 ? x.effort : 'medium',
      cost: ['free', 'free-extras', 'paid', 'check'].indexOf(x.cost) > -1 ? x.cost : 'check',
      minutes: Math.max(1, Math.min(240, parseInt(x.minutes, 10) || 15)),
      about: clean(x.about, 400), addedBy: by,
    };
    const rating = cleanRating(x.rating);
    await update((state) => {
      // The same name or the same website is a duplicate. Big sites that hold many different pages (a Facebook group, say)
      // are only a duplicate when the name matches too.
      const same = (a, b) => !!a && !!b && (a === b || a.endsWith('.' + b) || b.endsWith('.' + a));
      const twin = catalog(state).find((c) => c.name.toLowerCase() === name.toLowerCase() || (same(c.domain, site.domain) && !MANY_PAGES.test(site.domain)));
      if (twin) throw bad(`That site is already on the list as “${twin.name}”.`);
      state.custom.push(site);
      const e = entry(state, site.id);
      if (rating !== '') { e.rating = rating; e.ratingDate = dayOf(body.today); e.ratingBy = by; }
      log(e, by, 'added it to the list', null);
    }, `Get Listed: add ${site.domain}`);
    return { site };
  }

  /** Opens each listing that has a "Link to our listing" and records what it finds. */
  async function checkSites(ids, by) {
    const state = await read(), known = {};
    catalog(state).forEach((s) => { known[s.id] = s; });
    const todo = ids.filter((id) => known[id] && canCheck(known[id]) && state.sites[id] && state.sites[id].listingUrl && state.sites[id].status !== 'skipped');
    const results = {}, opened = {};
    await Promise.all(todo.map(async (id) => { opened[id] = state.sites[id].listingUrl; results[id] = analyse(await fetchPage(opened[id]), opened[id]); }));
    if (!todo.length) return { checked: [], results };
    await update((cur) => {
      todo.forEach((id) => {
        const site = entry(cur, id), r = results[id], was = site.check && site.check.result;
        if (site.listingUrl !== opened[id]) return; // someone changed the link while it was being checked
        // Someone saw the link with their own eyes: "couldn't check" or "not in the HTML" doesn't undo that.
        if (was === 'seen' && ['blocked', 'missing', 'listed'].indexOf(r.result) > -1) { site.check.tried = r.at; return; }
        site.check = r;
        const found = r.result === 'followed' || r.result === 'nofollow';
        if (found && site.status !== 'live') {
          log(site, by, 'found our link (' + r.result + ')', { status: [site.status, 'live'] });
          site.status = 'live'; site.liveAt = site.liveAt || r.at; site.laterUntil = '';
        } else if (was && was !== r.result) {
          log(site, by, 'checked the link: ' + ({ followed: 'followed', nofollow: 'nofollow', listed: 'our website is on the page', missing: 'link not found', gone: 'page gone', blocked: 'couldn’t check' }[r.result]), null);
        }
      });
      cur.lastCheck = new Date().toISOString();
    }, `Get Listed: check ${todo.length} listing${todo.length === 1 ? '' : 's'}`);
    return { checked: todo, results };
  }
  /** The listings checked longest ago, up to `n`. Runs every day, and from "Check links now". */
  async function checkDue(n, by) {
    const state = await read();
    const ids = catalog(state)
      .map((s) => ({ s, st: state.sites[s.id] || {} }))
      .filter((x) => canCheck(x.s) && x.st.listingUrl && x.st.status !== 'skipped')
      .sort((a, b) => (lastTry(a.st) < lastTry(b.st) ? -1 : 1))
      .slice(0, n).map((x) => x.s.id);
    return checkSites(ids, by || 'Daily check');
  }

  /** What the page sends: GET shows everything, POST { action } changes it. */
  async function handle(method, body, user) {
    if (method === 'GET') return view();
    const a = body && body.action;
    if (a === 'listings-update') return updateSite(body, user);
    if (a === 'listings-kit') return saveKit(body, user);
    if (a === 'listings-dr') return saveDr(body, user);
    if (a === 'listings-add') return addSite(body, user);
    if (a === 'listings-check') {
      const ids = (Array.isArray(body.ids) ? body.ids : []).map(String).slice(0, 8);
      return ids.length ? checkSites(ids, nameOf(user)) : checkDue(8, nameOf(user));
    }
    throw bad('Unknown action.');
  }
  /** A new, empty list (nothing saved yet and nothing to check). */
  const empty = async () => seal(slim(normalize({})), secret);
  return { handle, checkDue, empty };
}
const _test = { seal, unseal, linksIn, analyse, cleanUrl, normalize };

module.exports = { listings, _test };
