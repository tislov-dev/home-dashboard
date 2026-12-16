# Home Dashboard

A lightweight, installable PWA wall/desk dashboard designed for repurposing an Android tablet (built for the Samsung Galaxy Tab S6 Lite).

**Live Dashboard:** https://tislov-dev.github.io/home-dashboard/

## Features

- **12-Hour Clock & Date:** Large tabular clock with bold Gregorian date and an optional Calgary UTC-6 lock (handles Alberta's permanent UTC-6 offset on older Android tablets).
- **Weather (Environment Canada + Open-Meteo):** Current conditions from the nearest Environment Canada station reading (falls back to the Open-Meteo model if unavailable or older than 2.5 h); hourly and daily forecast from Open-Meteo's Canadian GEM model. Current conditions with condition-based icon & ambient card animations (sun rays, twinkling stars, falling rain/snow, drifting clouds/fog, lightning), feels-like, high/low, wind, humidity, **Next 6 Hours** hourly forecast, and 3-day outlook — auto-refreshes every 15 minutes with offline caching.
- **Prayer Timings (`iqamah.ca`):** Live Adhan and resolved Iqamah times for IISC Calgary, live countdown to the next Adhan (rolling over to tomorrow's Fajr after Isha), full-year offline cache, and an interactive **12-Month Timetable** modal.
- **5 Switchable Themes:** Midnight Gold, **E-Paper (E-Ink)**, E-Ink Dark, Warm Daylight, and Emerald Masjid.
- **Tablet Kiosk Ready:** Fullscreen toggle, Screen Wake Lock, auto night dimming (11:00 PM – 5:30 AM), and persistent Settings.

## Preview Locally

```bash
open index.html
# or serve over local Wi-Fi:
python3 -m http.server 8000
```
