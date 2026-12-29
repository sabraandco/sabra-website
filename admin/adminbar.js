/* The top bar on every /admin page. A page puts <header class="abar" data-current="seo"></header> where the bar goes
   and this fills it: the Sabra & Co. mark, the same links everywhere, the current page as a white pill, Log out, and on
   phones a Menu button that opens a full-width list. Looks: /admin/admin.css. */
(function () {
  var LINKS = [
    ['/admin/', 'Overview', 'overview'],
    ['/admin/seo.html', 'SEO · GEO · AEO', 'seo'],
    ['/admin/visitors.html', 'Visitors', 'visitors'],
    ['/admin/competitors.html', 'Competitors', 'competitors'],
    ['/admin/listings.html', 'Get listed', 'listings'],
    ['/admin/reports.html', 'Reports', 'reports'],
    ['/admin/newsletter.html', 'Newsletter', 'newsletter'],
    ['https://www.sabraandcompany.com/', 'View site ↗', 'site']
  ];
  function logout(e) {
    e.preventDefault();
    fetch('/api/admin-login?logout=1', { credentials: 'same-origin' }).catch(function () {}).then(function () { location.href = '/admin/'; });
  }
  function build(bar) {
    var current = bar.getAttribute('data-current') || '';
    bar.innerHTML = '';
    var brand = document.createElement('a');
    brand.className = 'abar__brand'; brand.href = '/admin/'; brand.setAttribute('aria-label', 'Admin overview');
    brand.innerHTML = '<img src="/favicon.png" alt="" width="38" height="38"><span>SABRA &amp; CO.</span><small>admin</small>';
    bar.appendChild(brand);
    var nav = document.createElement('nav'); nav.className = 'abar__nav'; nav.setAttribute('aria-label', 'Site admin');
    LINKS.forEach(function (l) {
      var a = document.createElement('a'); a.className = 'abar__link'; a.href = l[0]; a.textContent = l[1];
      if (l[2] === current) a.setAttribute('aria-current', 'page');
      if (l[2] === 'site') { a.target = '_blank'; a.rel = 'noopener'; }
      nav.appendChild(a);
    });
    bar.appendChild(nav);
    var end = document.createElement('div'); end.className = 'abar__end';
    var out = document.createElement('a'); out.className = 'abar__out'; out.href = '/api/admin-login?logout=1'; out.textContent = 'Log out'; out.addEventListener('click', logout);
    end.appendChild(out); bar.appendChild(end);

    // phone menu
    var btn = document.createElement('button');
    btn.type = 'button'; btn.className = 'abar__menu'; btn.setAttribute('aria-expanded', 'false'); btn.setAttribute('aria-controls', 'abar-sheet');
    var here = LINKS.filter(function (l) { return l[2] === current; })[0];
    btn.innerHTML = '<span class="abar__here">' + (here ? here[1] : 'Menu') + '</span><span class="abar__burger" aria-hidden="true"><i></i><i></i><i></i></span><span class="abar__sr">Open the admin menu</span>';
    bar.appendChild(btn);
    var sheet = document.createElement('nav'); sheet.id = 'abar-sheet'; sheet.className = 'abar__sheet'; sheet.setAttribute('aria-label', 'Site admin'); sheet.hidden = true;
    nav.querySelectorAll('a').forEach(function (a) { var c = a.cloneNode(true); c.className = 'abar__sheet-link'; sheet.appendChild(c); });
    var o = out.cloneNode(true); o.className = 'abar__sheet-out'; o.addEventListener('click', logout); sheet.appendChild(o);
    document.body.appendChild(sheet);
    function set(open) { btn.setAttribute('aria-expanded', String(open)); sheet.hidden = !open; document.documentElement.classList.toggle('abar-open', open); }
    btn.addEventListener('click', function () { set(sheet.hidden); });
    sheet.addEventListener('click', function (e) { if (e.target === sheet || e.target.closest('a')) set(false); });
    document.addEventListener('keydown', function (e) { if (e.key === 'Escape' && !sheet.hidden) { set(false); btn.focus(); } });
    window.matchMedia('(min-width: 1241px)').addEventListener('change', function (m) { if (m.matches) set(false); });
  }
  function init() { var bar = document.querySelector('header.abar'); if (bar && !bar.querySelector('.abar__brand')) build(bar); }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();
})();
