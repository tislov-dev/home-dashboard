# Home Dashboard

A lightweight, installable PWA wall/desk dashboard designed for repurposing an Android tablet (built for the Samsung Galaxy Tab S6 Lite).

The dashboard runs as a Cloudflare Worker behind Cloudflare Access, so only people you allow can open it.

## Features

- **12-Hour Clock & Date:** Large tabular clock with bold Gregorian date and an optional Calgary UTC-6 lock (handles Alberta's permanent UTC-6 offset on older Android tablets).
- **Weather (Open-Meteo):** Current conditions with condition-based icon & ambient card animations (sun rays, twinkling stars, falling rain/snow, drifting clouds/fog, lightning), feels-like, high/low, wind, humidity, **Next 6 Hours** hourly forecast, and 3-day outlook — auto-refreshes every 15 minutes with offline caching.
- **Prayer Timings (`iqamah.ca`, fetched and validated by the Worker):** Live Adhan and resolved Iqamah times for IISC Calgary, live countdown to the next Adhan (rolling over to tomorrow's Fajr after Isha), full-year offline cache, and an interactive **12-Month Timetable** modal.
- **5 Switchable Themes:** Midnight Gold, **E-Paper (E-Ink)**, E-Ink Dark, Warm Daylight, and Emerald Masjid.
- **Tablet Kiosk Ready:** Fullscreen toggle, Screen Wake Lock, auto night dimming (11:00 PM – 5:30 AM), and persistent Settings.

## How it's put together

```
public/        static dashboard (index.html, app.js, sw.js, manifest, icons)
src/index.js   Worker entry: Access check, security headers, API routes
src/access.js  verifies the Cloudflare Access JWT on every request
src/prayer.js  fetches iqamah.ca schedule files and parses them as data (never executed)
src/weather.js Open-Meteo proxy with validated, rounded coordinates
```

Every request, static files included, goes through the Worker. It refuses anything without a valid
Access token for this application (it fails closed if `TEAM_DOMAIN` or `ACCESS_AUD` is unset), and sets a
strict Content-Security-Policy (`script-src 'self'`, `connect-src 'self'`, `frame-ancestors 'none'`) plus
HSTS, `nosniff`, `Referrer-Policy` and `Permissions-Policy`. The page only talks to its own origin:

- `GET /api/prayer-times`: IISC Adhan and Iqamah schedules from iqamah.ca, cached for an hour with a week-long stale fallback.
- `GET /api/weather?lat=..&lon=..`: Open-Meteo forecast, reduced to the numeric fields the page renders.

## Deploy to Cloudflare

1. `npm install`
2. Create the Access application first: Zero Trust > Access > Applications > Add > Self-hosted, for the
   hostname you will use (or enable Access on the workers.dev URL from the Worker's Settings > Domains & Routes). Add an Allow policy for your email
   (One-time PIN login works without any identity provider). Set the session duration long enough for the
   tablet, for example 1 month.
3. Copy the application's **AUD tag** and your team domain into `wrangler.jsonc` under `vars`
   (`ACCESS_AUD`, `TEAM_DOMAIN` as `https://<team>.cloudflareaccess.com`), and uncomment `routes` with your hostname.
4. `npx wrangler deploy`
5. On the tablet, open the new URL, sign in once with the emailed code, and reinstall the PWA from there.
6. Turn off GitHub Pages for this repo (Settings > Pages) and consider making the repo private.

`workers_dev` and `preview_urls` are disabled so the Worker is only reachable on the protected hostname.

## Develop locally

```bash
npm install
cp .dev.vars.example .dev.vars   # ACCESS_DEV_BYPASS=true, honoured on localhost only
npm run dev                      # http://localhost:8787
npm test
```
