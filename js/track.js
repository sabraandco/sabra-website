/* Sabra & Co. first party visit tracking. Sends page views to /api/track so the
   /admin Visitors pages can show each visit. No third party, no cross site cookies:
   a random visitor id in localStorage and a session id in sessionStorage. */
(function () {
  if (navigator.webdriver) return;
  var loc = location, doc = document;
  function rid() { return Math.random().toString(36).slice(2, 10) + Date.now().toString(36); }
  function ls(k, v) { try { if (v === undefined) return localStorage.getItem(k); localStorage.setItem(k, v); } catch (e) { return null; } }
  function ss(k, v) { try { if (v === undefined) return sessionStorage.getItem(k); sessionStorage.setItem(k, v); } catch (e) { return null; } }
  var vid = ls('sc_vid'); if (!vid) { vid = rid(); ls('sc_vid', vid); }
  var sid = ss('sc_sid'), last = +ss('sc_last') || 0, isNew = false;
  if (!sid || Date.now() - last > 30 * 60 * 1000) { sid = rid(); ss('sc_sid', sid); isNew = true; }
  ss('sc_last', String(Date.now()));

  var q = {}; try { new URLSearchParams(loc.search).forEach(function (v, k) { q[k] = v; }); } catch (e) {}
  var UTM = ['utm_source', 'utm_medium', 'utm_campaign', 'utm_term', 'utm_content', 'keyword', 'matchtype'];
  var CLICK = ['gclid', 'gbraid', 'wbraid', 'msclkid', 'fbclid', 'ttclid', 'li_fat_id'];
  var utm = {}, clicks = {};
  UTM.forEach(function (k) { if (q[k]) utm[k] = q[k]; });
  CLICK.forEach(function (k) { if (q[k]) clicks[k] = q[k]; });

  var ua = navigator.userAgent;
  var device = /Mobi|Android(?!.*Tablet)|iPhone/i.test(ua) ? 'mobile' : /iPad|Tablet|Android/i.test(ua) ? 'tablet' : 'desktop';
  var browser = /Edg\//.test(ua) ? 'Edge' : /OPR\//.test(ua) ? 'Opera' : /Chrome\//.test(ua) && !/Chromium/.test(ua) ? 'Chrome' : /Safari\//.test(ua) && /Version\//.test(ua) ? 'Safari' : /Firefox\//.test(ua) ? 'Firefox' : 'Other';
  var os = /Windows/.test(ua) ? 'Windows' : /iPhone|iPad/.test(ua) ? 'iOS' : /Mac OS/.test(ua) ? 'macOS' : /Android/.test(ua) ? 'Android' : /Linux/.test(ua) ? 'Linux' : 'Other';
  var tz = ''; try { tz = Intl.DateTimeFormat().resolvedOptions().timeZone || ''; } catch (e) {}

  var session = isNew ? {
    id: sid, visitor_id: vid, landing_url: loc.href, referrer: doc.referrer || '',
    utm: utm, click_ids: clicks, device: device, browser: browser, os: os,
    screen: screen.width + 'x' + screen.height, language: navigator.language || '', tz: tz, user_agent: ua
  } : { id: sid, visitor_id: vid };

  var entered = new Date().toISOString(), active = 0, maxScroll = 0, lastTick = Date.now(), visible = !doc.hidden;
  function scrollPct() { var h = doc.documentElement, d = Math.max(h.scrollHeight - innerHeight, 1); return Math.min(100, Math.round((scrollY + 0) / d * 100)); }
  function tick() { var now = Date.now(); if (visible) active += Math.min(now - lastTick, 15000); lastTick = now; }
  doc.addEventListener('visibilitychange', function () { tick(); visible = !doc.hidden; });
  addEventListener('scroll', function () { var p = scrollPct(); if (p > maxScroll) maxScroll = p; }, { passive: true });
  ['mousemove', 'keydown', 'touchstart'].forEach(function (ev) { addEventListener(ev, function () { lastTick = Math.max(lastTick, Date.now() - 15000); }, { passive: true }); });

  var sent0 = false;
  function send(final) {
    tick();
    var view = { path: loc.pathname, title: doc.title.slice(0, 160), entered_at: entered, active_s: Math.round(active / 1000), scroll: Math.max(maxScroll, scrollPct()) };
    if (final) view.left_at = new Date().toISOString();
    var body = JSON.stringify({ s: sent0 ? { id: sid, visitor_id: vid } : session, v: view, lead: window.__scLead || null });
    sent0 = true; window.__scLead = null;
    try {
      if (final && navigator.sendBeacon) { navigator.sendBeacon('/api/track', new Blob([body], { type: 'application/json' })); return; }
      fetch('/api/track', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: body, keepalive: true }).catch(function () {});
    } catch (e) {}
  }
  send(false);
  var hb = setInterval(function () { if (!doc.hidden) send(false); }, 15000);
  addEventListener('pagehide', function () { clearInterval(hb); send(true); });
  // forms: mark the session as a lead when an inquiry form is submitted
  doc.addEventListener('submit', function (e) {
    var f = e.target; if (!f || !f.querySelector) return;
    var em = f.querySelector('input[type=email]'), nm = f.querySelector('input[name*=name i], input[id*=name i]');
    if (em && em.value) { window.__scLead = { email: em.value.slice(0, 120), name: nm && nm.value ? nm.value.slice(0, 80) : '' }; send(false); }
  }, true);
})();
