# sabraandcompany.com

Static HTML site for Sabra & Co. (Colorado Springs interior design). GitHub `main` deploys to
Vercel automatically. Sabra makes every change through Claude; she does not edit or sync files herself.

## Publishing a Journal post
Posts are added by Claude, not through /admin. For each new post:
1. Build `<slug>.html` from `post-template.html` (fill every `{{...}}` placeholder; the breadcrumb is
   Home > Design Journal > the post).
2. Add a card for it at the top of the grid in `blog.html`.
3. Add its URL to `sitemap.xml`.
4. Add it to the top of the "## Design Journal" list in `llms.txt`:
   `- [Title](https://www.sabraandcompany.com/<slug>.html): meta description`
5. Keep the meta description 70 to 165 characters and the full `<title>` 30 to 65, counting the
   " | Sabra & Co." ending (so the post title itself is 51 characters at most; the H1 can be longer).
   In the byline, mark the publish date as `<time datetime="{{ISO_DATE}}">Month D, YYYY</time>`.
6. Internal links: fill the template's "Keep reading" block with 2 related posts, link to the new post
   from the Keep reading block of 1 or 2 older posts, and link an existing phrase in the text where it
   fits naturally. Every page should link to at least 3 other pages in its main content.

The dashboard at /admin checks all of this live, so a missed step shows up there.

## Projects (gallery)
- The gallery lists projects (Studio McGee style). Each project is its own page, `project-<slug>.html`, built
  the way `project-sage-green-bedroom.html` is: head copied from gallery.html with its own title, description,
  canonical, social image, breadcrumb (Home > Gallery > project) and WebPage dates; then kicker, title, deck,
  facts, hero photo, "The idea" and "What changed", a photo grid grouped by room, and a back link.
- For a new project: add a `.project-card` to the Projects grid on gallery.html (newest first), add the page
  to sitemap.xml and to the "## Projects" list in llms.txt. Photos get the same sizes as the rest of the site:
  `<slug>.jpg`, `<slug>.webp` and 400/600/800 webp variants in images/.
- Before and after sliders: a `.ba` figure per pair (see project-sage-green-bedroom.html). The before photo is
  cropped to the after photo's exact size as `images/before-<after-slug>.jpg` so the two line up.
- "Explore by room" pages (`rooms-bedrooms.html`, `rooms-living-rooms.html`, `rooms-kitchens.html`,
  `rooms-bathrooms.html`) show every photo of that room type across projects, grouped by project. When a new
  project goes up, add its photos to the matching room pages too.

## Writing rules
- gallery.html and the rooms pages are tagged `CollectionPage`; add each new project to the gallery's ItemList schema too.
- Phones show a "Book a Call" link (`.nav-book`) in the header of every page except contact and thank-you.
- Never add Review schema about Sabra & Co. itself: Google does not show stars for self-serving reviews.
- No em or en dashes in site copy (phone numbers and the like are fine).
- Every page carries the Google Analytics tag (G-05ZTH074FN) just before `</head>`. Copy the tag from an
  existing page: it also sends `phone_tap` and `email_tap` events that the weekly report counts.
- FAQs on pages and posts are `<details class="faq-item">` dropdowns with the question as an h3 in the summary.
- FAQ schema questions and answers must match the FAQ text visible on the page.
- Home, About and Services show "Last updated" (a `<time>` in the `page-updated` line above the footer)
  plus `dateModified` in a WebPage JSON-LD block. When you change one of those pages, update both dates.

## Dashboard and weekly report
- The admin works the same way as the one on the Kinetic Care Group sites (repo Kinetic-Care-Group/kcg-site), without
  its Content and Visual editors (Sabra does not want them). `/admin/` (admin/index.html) is the Overview: welcome, status
  tiles (deploy status of the newest commit from GitHub's public API, visitors, site check, pages on Google), tools,
  latest visitors, recent changes (commit titles from GitHub) and the weekly reports.
  Every admin page shares `admin/admin.css` and the bar built by `admin/adminbar.js` from
  `<header class="abar" data-current="..."></header>`; a new page gets its link added in adminbar.js. The dark
  heading band is `<header class="ad-band">` above `<main>`. Log out is `api/admin-login.js?logout=1`.
- `admin/seo.html` is KCG's SEO dashboard: tabs Overview (KPIs and "What to do next"), Charts, Pages & indexing, Search
  terms (watched keywords), Search Console, Analytics, PageSpeed, Playbook, Setup. Data: `api/search-console.js?dash=1` and
  `api/analytics.js?dash=1` (both built in `lib/seo-dash.js`, KCG's shapes), watched keywords `?keywords=1` (site_store
  `watch_keywords`, POST needs the admin login), indexing `?indexed=1` (every sitemap page, saved once a day). Pages whose
  file changed on GitHub in the last 28 days, by a commit whose title names the page, show "Changed" instead of a to-do.
- `admin/audit-core.js` is the one SEO/AEO/GEO audit. The dashboard (`admin/seo.html`) and the weekly
  email (`api/weekly-report.js`) both use it, so change checks there and both stay in step.
- The weekly report emails Sabra every Monday about 7am Mountain (cron in `vercel.json`). It needs the
  Google connection, which the dashboard saves server-side whenever it loads while connected.
- Server-side storage for it (encrypted Google token, last week's numbers) lives in the Supabase project
  "Sabra & Co CRM", tables `site_store` and `site_store_auth`, reached only through `lib/site-store.js`.
- Every sent report is archived (table `site_reports`) and listed at `/admin/reports.html`, which reads
  `api/weekly-report.js?list=1` and opens one with `?view=<id>`. Both need the admin login.
- Visit tracking: `js/track.js` (loaded on every public page after the GA tag) posts page views to
  `api/track.js`, which stores them in Supabase `site_sessions` / `site_pageviews` with Vercel's geo headers.
  `/admin/visitors.html` lists sessions (`api/track.js?sessions=1&days=N`) and `/admin/session.html?id=`
  shows one (`?session=<id>`). A form submit with an email marks the session as a lead. privacy.html
  describes this; keep it in step if tracking changes. `api/analytics.js?visitors=1` (GA4 rows) still exists.
- `/admin/competitors.html` reads `api/weekly-report.js?competitors=1` (POST `?competitors=refresh` takes a
  snapshot now). The competitor list and checks live in `lib/competitors.js`; snapshots go in Supabase table
  `site_competitors`, one per Monday run. It checks
  competitor sites only (site strength, 0 to 30) and lists our own positions from Search Console. There is no check of
  who ranks above us: search engines block Vercel, and Sabra does not want any new subscriptions or sign-ups. Do not
  suggest one.
- `/admin/listings.html` (Get Listed) tracks sites to be listed on, so more sites link here. Screen: `admin/listings.js`
  and `admin/listings.css`; engine: `lib/listings.js`; the site list and listing kit: `lib/listing-sites.js`. It talks to
  `api/weekly-report.js?listings=1`; a second cron (`?listings=cron`, daily) opens the listings and looks for our link.
  Saved encrypted in `site_store` under `listings`. This repo is public: no client names or logins in the code.
  A link counts only when it is followed and the site is rated 50 or more; ratings are typed in by hand. In the site list,
  `purpose: 'visibility'` keeps a listing out of the rating and `handCheck: true` means the server never opens it. Bump the
  `?v=` on listings.css and listings.js in `admin/listings.html` whenever either file changes.
- `package.json` exists only for `linkedom`, which the report uses to parse pages. No build step.

## Limits
- Vercel Hobby allows 12 serverless functions in `api/` and all 12 are used. A new endpoint must be
  folded into an existing function (query parameter routes, as weekly-report.js does); helpers go in `lib/`.
