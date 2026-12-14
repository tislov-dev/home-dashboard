(function () {
  "use strict";

  /* ── CONFIGURATION & PERSISTENCE ─────────────────────────────── */
  const STORAGE_KEY_SETTINGS = "home_dash_settings_v1";
  const STORAGE_KEY_SALAH = "home_dash_salah_cache_v1";
  const STORAGE_KEY_IQAMAH = "home_dash_iqamah_cache_v1";
  const STORAGE_KEY_WEATHER = "home_dash_weather_cache_v1";
  const CALGARY_UTC_OFFSET_MIN = -360; // Alberta permanent UTC-6

  const THEMES = [
    { id: "midnight",  label: "Midnight Gold",   metaColor: "#0b1017" },
    { id: "epaper",    label: "E-Paper (E-Ink)", metaColor: "#e9e6dc" },
    { id: "eink-dark", label: "E-Ink Dark",      metaColor: "#0c0c0b" },
    { id: "daylight",  label: "Warm Daylight",   metaColor: "#e8eef5" },
    { id: "emerald",   label: "Emerald Masjid",  metaColor: "#061410" },
  ];

  const DEFAULT_SETTINGS = {
    theme: "midnight",
    city: "Calgary",
    lat: 51.0447,
    lon: -114.0719,
    unit: "C",
    showSeconds: true,
    calgaryTzLock: true,
    weatherAnimations: true,
    nightDim: true,
  };

  function loadSettings() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY_SETTINGS);
      return raw ? { ...DEFAULT_SETTINGS, ...JSON.parse(raw) } : { ...DEFAULT_SETTINGS };
    } catch {
      return { ...DEFAULT_SETTINGS };
    }
  }

  let settings = loadSettings();
  let salahSchedule = loadJsonCache(STORAGE_KEY_SALAH);
  let iqamahSchedule = loadJsonCache(STORAGE_KEY_IQAMAH);
  let iqamahLive = false;
  let wakeLockSentinel = null;

  function loadJsonCache(key) {
    try {
      const raw = localStorage.getItem(key);
      return raw ? JSON.parse(raw) : null;
    } catch {
      return null;
    }
  }

  function saveJsonCache(key, data) {
    try {
      localStorage.setItem(key, JSON.stringify(data));
    } catch {
      // Ignore storage quota errors
    }
  }

  /* ── TIME HELPERS ────────────────────────────────────────────── */
  function getNow() {
    const d = new Date();
    if (!settings.calgaryTzLock) return d;
    return new Date(d.getTime() + (d.getTimezoneOffset() + CALGARY_UTC_OFFSET_MIN) * 60000);
  }

  function toIsoDate(d) {
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, "0");
    const day = String(d.getDate()).padStart(2, "0");
    return `${y}-${m}-${day}`;
  }

  function addDays(d, days) {
    const next = new Date(d.getFullYear(), d.getMonth(), d.getDate() + days);
    return next;
  }

  /* ── CLOCK & NIGHT DIMMING ───────────────────────────────────── */
  let lastRenderedDateKey = "";

  function updateClock() {
    const now = getNow();
    let h = now.getHours();
    const m = now.getMinutes();
    const s = now.getSeconds();
    const ampm = h >= 12 ? "PM" : "AM";
    const h12 = h % 12 || 12;

    document.getElementById("clock-hm").innerHTML =
      `${h12}<span class="time-colon">:</span>${String(m).padStart(2, "0")}`;
    document.getElementById("clock-ampm").textContent = ampm;
    document.getElementById("clock-sec").textContent = String(s).padStart(2, "0");

    const dateKey = toIsoDate(now);
    if (dateKey !== lastRenderedDateKey) {
      lastRenderedDateKey = dateKey;
      document.getElementById("date-gregorian").textContent = now.toLocaleDateString("en-US", {
        weekday: "long",
        month: "short",
        day: "numeric",
        year: "numeric",
      });
      document.getElementById("label-zuhr").textContent = now.getDay() === 5 ? "Jumu‘ah" : "Dhuhr";
    }

    // Night dim check (23:00 -> 05:30)
    const minsOfDay = h * 60 + m;
    const shouldDim = settings.nightDim && (minsOfDay >= 23 * 60 || minsOfDay < 5 * 60 + 30);
    document.body.classList.toggle("night-dimmed", shouldDim);

    // Refresh countdown every second
    updatePrayerDisplay(now);

    // Drift-free alignment to next whole second
    setTimeout(updateClock, 1000 - (Date.now() % 1000));
  }

  /* ── IQAMAH.CA SCHEDULE LOADING & RESOLUTION ─────────────────── */
  function resolveIqamahTime(iqamahValue, adhanValue) {
    const iq = String(iqamahValue == null ? "" : iqamahValue).trim();
    if (!iq) return "—";
    if (!iq.includes("+")) return iq;

    const offMatch = /\+\s*(\d+)/.exec(iq);
    const offset = offMatch ? parseInt(offMatch[1], 10) : 0;

    const t = /(\d{1,2}):(\d{2})\s*(AM|PM)/i.exec(String(adhanValue || ""));
    if (!t) return iq;

    let h = parseInt(t[1], 10) % 12;
    if (/PM/i.test(t[3])) h += 12;

    const total = (h * 60 + parseInt(t[2], 10) + offset + 1440) % 1440;
    const hh = Math.floor(total / 60);
    const mm = total % 60;
    const suffix = hh >= 12 ? "PM" : "AM";
    const h12 = hh % 12 || 12;
    return `${h12}:${String(mm).padStart(2, "0")} ${suffix}`;
  }

  function parseClockOnDate(timeStr, baseDate) {
    const m = /(\d{1,2}):(\d{2})\s*(AM|PM)/i.exec(String(timeStr || ""));
    if (!m) return null;
    let h = parseInt(m[1], 10) % 12;
    if (/PM/i.test(m[3])) h += 12;
    return new Date(baseDate.getFullYear(), baseDate.getMonth(), baseDate.getDate(), h, parseInt(m[2], 10), 0, 0);
  }

  function escapeHtml(value) {
    return String(value == null ? "" : value).replace(/[&<>"']/g, (c) => ({
      "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
    })[c]);
  }

  function formatCountdown(ms) {
    const totalSec = Math.max(0, Math.floor(ms / 1000));
    const hrs = Math.floor(totalSec / 3600);
    const mins = Math.floor((totalSec % 3600) / 60);
    const secs = totalSec % 60;
    if (hrs > 0) return `${hrs}h ${String(mins).padStart(2, "0")}m`;
    if (mins > 0) return `${mins}m ${String(secs).padStart(2, "0")}s`;
    return `${secs}s`;
  }

  function setIqamahStatus(state, text) {
    const dot = document.getElementById("iqamah-dot");
    dot.className = "status-dot" + (state === "live" ? "" : ` ${state}`);
    document.getElementById("iqamah-status").textContent = text;
  }

  async function fetchJson(path) {
    const res = await fetch(path, { cache: "no-store", credentials: "same-origin" });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const type = res.headers.get("Content-Type") || "";
    if (!type.includes("application/json")) throw new Error("Unexpected response");
    return res.json();
  }

  // Prayer data comes from this dashboard's own Worker, which fetches and
  // validates iqamah.ca's schedule files server-side. No third-party script
  // runs in this page.
  async function fetchIqamahData() {
    try {
      const data = await fetchJson("/api/prayer-times");
      if (data && data.salah && data.iqamah) {
        salahSchedule = data.salah;
        iqamahSchedule = data.iqamah;
        saveJsonCache(STORAGE_KEY_SALAH, salahSchedule);
        saveJsonCache(STORAGE_KEY_IQAMAH, iqamahSchedule);
        iqamahLive = true;
        rebuildScheduleIndex();
        setIqamahStatus(data.stale ? "cached" : "live", data.stale ? "iqamah.ca · Cached" : "iqamah.ca · Live");
        updatePrayerDisplay(getNow());
      } else {
        throw new Error("Incomplete prayer data");
      }
    } catch {
      if (salahSchedule && iqamahSchedule) {
        setIqamahStatus("cached", "iqamah.ca · Cached");
      } else {
        setIqamahStatus("error", "iqamah.ca · Offline");
        document.getElementById("next-sub").textContent = "Unable to reach iqamah.ca";
      }
    }
  }

  const PRAYER_KEYS = [
    { key: "fajr",    name: "Fajr" },
    { key: "zuhr",    name: "Dhuhr" },
    { key: "asr",     name: "Asr" },
    { key: "maghrib", name: "Maghrib" },
    { key: "isha",    name: "Isha" },
  ];

  // Indexes schedule entries by MM-DD so rolling 12-month views still work
  // seamlessly past iqamah.ca's published year boundary (clearly flagged as projected).
  let salahByMd = null;
  let iqamahByMd = null;
  let scheduleCoverage = null;

  function rebuildScheduleIndex() {
    if (!salahSchedule || !iqamahSchedule) return;
    salahByMd = {};
    iqamahByMd = {};

    const salahKeys = Object.keys(salahSchedule).sort();
    const iqamahKeys = Object.keys(iqamahSchedule).sort();
    for (const k of salahKeys) {
      salahByMd[k.slice(5)] = { rec: salahSchedule[k], year: k.slice(0, 4) };
    }
    for (const k of iqamahKeys) {
      iqamahByMd[k.slice(5)] = { rec: iqamahSchedule[k], year: k.slice(0, 4) };
    }
    scheduleCoverage = {
      start: iqamahKeys[0] || salahKeys[0] || "",
      end: salahKeys[salahKeys.length - 1] || iqamahKeys[iqamahKeys.length - 1] || "",
      days: Math.max(salahKeys.length, iqamahKeys.length),
    };
  }

  function lookupScheduleForIso(iso) {
    if (!salahSchedule || !iqamahSchedule) return null;
    if (salahSchedule[iso] && iqamahSchedule[iso]) {
      return { salah: salahSchedule[iso], iqamah: iqamahSchedule[iso], projectedFromYear: null };
    }
    if (!salahByMd || !iqamahByMd) rebuildScheduleIndex();
    let md = iso.slice(5);
    if (md === "02-29" && (!salahByMd[md] || !iqamahByMd[md])) md = "02-28";
    const sEntry = salahByMd && salahByMd[md];
    const iEntry = iqamahByMd && iqamahByMd[md];
    if (sEntry && iEntry) {
      return {
        salah: sEntry.rec,
        iqamah: iEntry.rec,
        projectedFromYear: sEntry.year,
      };
    }
    return null;
  }

  function setFormattedTimeCell(id, timeStr) {
    const el = document.getElementById(id);
    if (!el) return;
    const m = /^(\d{1,2}:\d{2})\s*(AM|PM)$/i.exec(String(timeStr || "").trim());
    if (m) {
      el.innerHTML = `${m[1]}<span class="t-ap">${m[2].toUpperCase()}</span>`;
    } else {
      el.textContent = timeStr || "—";
    }
  }

  function updatePrayerDisplay(now) {
    if (!salahSchedule || !iqamahSchedule) return;

    const todayKey = toIsoDate(now);
    const todayData = lookupScheduleForIso(todayKey);

    if (!todayData) {
      document.getElementById("next-name").textContent = "Schedule Unavailable";
      document.getElementById("next-sub").textContent = `No iqamah.ca entry for ${todayKey}`;
      document.getElementById("next-countdown").textContent = "--";
      return;
    }

    const todaySalah = todayData.salah;
    const todayIqamah = todayData.iqamah;
    document.getElementById("prayer-footer-left").textContent = todayData.projectedFromYear
      ? `IISC Calgary (${todayData.projectedFromYear} reference)`
      : "IISC Calgary Schedule";

    // Fill table for today
    setFormattedTimeCell("adhan-sunrise", todaySalah.sunrise || "—");

    const resolvedToday = {};
    for (const p of PRAYER_KEYS) {
      const adhanStr = todaySalah[p.key] || "—";
      const iqStr = resolveIqamahTime(todayIqamah[p.key], adhanStr);
      resolvedToday[p.key] = {
        adhanStr,
        iqStr,
        adhanDate: parseClockOnDate(adhanStr, now),
        iqDate: parseClockOnDate(iqStr, now),
      };
      setFormattedTimeCell(`adhan-${p.key}`, adhanStr);
      setFormattedTimeCell(`iqamah-${p.key}`, iqStr);
    }

    // Determine next upcoming Adhan across today & tomorrow
    let activeKey = null;
    let nextInfo = null;

    for (const p of PRAYER_KEYS) {
      const item = resolvedToday[p.key];
      if (item.adhanDate && item.adhanDate > now) {
        activeKey = p.key;
        nextInfo = {
          name: (p.key === "zuhr" && now.getDay() === 5) ? "Jumu‘ah / Dhuhr" : p.name,
          adhanStr: item.adhanStr,
          iqStr: item.iqStr,
          targetDate: item.adhanDate,
          isTomorrow: false,
        };
        break;
      }
    }

    // After Isha Adhan -> look up tomorrow's Fajr Adhan
    if (!nextInfo) {
      const tomorrow = addDays(now, 1);
      const tData = lookupScheduleForIso(toIsoDate(tomorrow));
      if (tData) {
        const adhanStr = tData.salah.fajr;
        const iqStr = resolveIqamahTime(tData.iqamah.fajr, adhanStr);
        const adhanDate = parseClockOnDate(adhanStr, tomorrow);
        nextInfo = {
          name: "Fajr",
          adhanStr,
          iqStr,
          targetDate: adhanDate,
          isTomorrow: true,
        };
      }
    }

    // Style prayer rows
    const sunriseDate = parseClockOnDate(todaySalah.sunrise, now);
    const sunriseRow = document.querySelector('[data-prayer="sunrise"]');
    if (sunriseRow) {
      sunriseRow.classList.toggle("passed", Boolean(sunriseDate && sunriseDate <= now));
    }

    for (const p of PRAYER_KEYS) {
      const row = document.querySelector(`[data-prayer="${p.key}"]`);
      if (!row) continue;
      const item = resolvedToday[p.key];
      const isPassed = Boolean(item.adhanDate && item.adhanDate <= now);
      const isActive = p.key === activeKey;

      row.classList.toggle("active", isActive);
      row.classList.toggle("passed", isPassed && !isActive);

      const nameCell = row.querySelector(".prayer-name-cell");
      let tag = nameCell.querySelector(".prayer-tag");
      if (isActive) {
        if (!tag) {
          tag = document.createElement("span");
          tag.className = "prayer-tag";
          nameCell.appendChild(tag);
        }
        tag.textContent = "Next";
      } else if (tag) {
        tag.remove();
      }
    }

    // Render next-prayer banner (always counts down to next Adhan)
    const banner = document.getElementById("next-banner");
    if (nextInfo && nextInfo.targetDate) {
      const diff = nextInfo.targetDate - now;
      banner.classList.remove("iqamah-soon");
      document.getElementById("next-label").textContent = nextInfo.isTomorrow
        ? "Next Prayer · Tomorrow"
        : "Next Prayer";
      document.getElementById("next-name").textContent = nextInfo.name;
      document.getElementById("next-sub").textContent = nextInfo.isTomorrow
        ? `Adhan ${nextInfo.adhanStr} · Iqamah ${nextInfo.iqStr}`
        : "";
      document.getElementById("next-countdown").textContent = formatCountdown(diff);
      document.getElementById("next-countdown-sub").textContent = "until adhan";
    }
  }

  /* ── WEATHER (OPEN-METEO) ────────────────────────────────────── */
  const WMO_MAP = {
    0:  ["Clear Sky", "clear"],
    1:  ["Mostly Clear", "partly"],
    2:  ["Partly Cloudy", "partly"],
    3:  ["Overcast", "cloudy"],
    45: ["Fog", "fog"],
    48: ["Rime Fog", "fog"],
    51: ["Light Drizzle", "rain"],
    53: ["Drizzle", "rain"],
    55: ["Heavy Drizzle", "rain"],
    56: ["Freezing Drizzle", "sleet"],
    57: ["Freezing Drizzle", "sleet"],
    61: ["Light Rain", "rain"],
    63: ["Rain", "rain"],
    65: ["Heavy Rain", "rain"],
    66: ["Freezing Rain", "sleet"],
    67: ["Freezing Rain", "sleet"],
    71: ["Light Snow", "snow"],
    73: ["Snow", "snow"],
    75: ["Heavy Snow", "snow"],
    77: ["Snow Grains", "snow"],
    80: ["Rain Showers", "rain"],
    81: ["Showers", "rain"],
    82: ["Heavy Showers", "rain"],
    85: ["Snow Showers", "snow"],
    86: ["Heavy Snow Showers", "snow"],
    95: ["Thunderstorm", "storm"],
    96: ["Thunderstorm & Hail", "storm"],
    99: ["Severe Storm", "storm"],
  };

  function weatherSvg(kind, isDay = 1, animated = false) {
    const sun = `
      <g class="wx-sun-rays" stroke="var(--wx-sun)" stroke-width="3" stroke-linecap="round">
        <line x1="32" y1="8" x2="32" y2="14"/><line x1="32" y1="50" x2="32" y2="56"/>
        <line x1="8" y1="32" x2="14" y2="32"/><line x1="50" y1="32" x2="56" y2="32"/>
        <line x1="15" y1="15" x2="19.5" y2="19.5"/><line x1="44.5" y1="44.5" x2="49" y2="49"/>
        <line x1="49" y1="15" x2="44.5" y2="19.5"/><line x1="19.5" y1="44.5" x2="15" y2="49"/>
      </g>
      <circle class="wx-sun-core" cx="32" cy="32" r="12" fill="var(--wx-sun)"/>`;
    const moon = `
      <g class="wx-moon"><path d="M40 16a16 16 0 1 0 10 28 13 13 0 1 1-10-28z" fill="var(--wx-moon)"/></g>
      ${animated ? `<circle class="wx-star" cx="48" cy="15" r="2" fill="var(--wx-moon)" style="animation-delay:0s"/><circle class="wx-star" cx="54" cy="25" r="1.4" fill="var(--wx-moon)" style="animation-delay:0.9s"/><circle class="wx-star" cx="15" cy="18" r="1.6" fill="var(--wx-moon)" style="animation-delay:1.7s"/>` : ""}`;
    const cloud = `<path d="M20 44h25a10 10 0 0 0 1-19.95A13 13 0 0 0 21 21a11 11 0 0 0-1 23z" fill="var(--wx-cloud)" stroke="var(--wx-cloud-stroke)" stroke-width="2.5" stroke-linejoin="round"/>`;
    const cloudDark = `<path d="M19 41h26a9.5 9.5 0 0 0 1-18.95A12.5 12.5 0 0 0 21.5 19 10.5 10.5 0 0 0 19 41z" fill="var(--wx-cloud-dark)"/>`;

    let inner = cloud;
    if (kind === "clear") {
      inner = isDay ? sun : moon;
    } else if (kind === "partly") {
      inner = isDay
        ? `<g transform="translate(8,-6) scale(0.72)">${sun}</g><g class="wx-cloud-drift">${cloud}</g>`
        : `<g transform="translate(10,-6) scale(0.75)">${moon}</g><g class="wx-cloud-drift">${cloud}</g>`;
    } else if (kind === "cloudy") {
      inner = `<g class="wx-cloud-back" transform="translate(6,-6) scale(0.82)" opacity="0.65">${cloudDark}</g><g class="wx-cloud-drift">${cloud}</g>`;
    } else if (kind === "fog") {
      inner = `<g class="wx-cloud-bob" transform="translate(0,-6)">${cloudDark}</g>
        <g stroke="var(--wx-cloud-dark)" stroke-width="3" stroke-linecap="round">
          <line class="wx-fog-line" x1="14" y1="44" x2="50" y2="44" style="animation-delay:0s"/>
          <line class="wx-fog-line" x1="18" y1="51" x2="46" y2="51" style="animation-delay:1.4s"/>
        </g>`;
    } else if (kind === "rain" || kind === "sleet") {
      inner = `<g class="wx-cloud-bob" transform="translate(0,-5)">${cloudDark}</g>
        <g stroke="var(--wx-rain)" stroke-width="3" stroke-linecap="round">
          <line class="wx-drop" x1="22" y1="42" x2="19" y2="51" style="animation-delay:0s"/>
          <line class="wx-drop" x1="32" y1="42" x2="29" y2="53" style="animation-delay:0.35s"/>
          <line class="wx-drop" x1="42" y1="42" x2="39" y2="51" style="animation-delay:0.7s"/>
        </g>`;
    } else if (kind === "snow") {
      inner = `<g class="wx-cloud-bob" transform="translate(0,-5)">${cloud}</g>
        <g fill="var(--wx-snow)">
          <circle class="wx-flake" cx="22" cy="45" r="2.6" style="animation-delay:0s"/>
          <circle class="wx-flake" cx="32" cy="47" r="2.6" style="animation-delay:0.55s"/>
          <circle class="wx-flake" cx="42" cy="45" r="2.6" style="animation-delay:1.1s"/>
          <circle class="wx-flake" cx="27" cy="51" r="2.1" style="animation-delay:1.55s"/>
          <circle class="wx-flake" cx="37" cy="51" r="2.1" style="animation-delay:0.25s"/>
        </g>`;
    } else if (kind === "storm") {
      inner = `<g class="wx-cloud-bob" transform="translate(0,-5)">${cloudDark}</g>
        <polygon class="wx-bolt" points="33,38 25,50 31,50 28,59 40,46 34,46" fill="var(--wx-bolt)"/>`;
    }
    return `<svg class="${animated ? "wx-anim" : ""}" viewBox="0 0 64 64" width="100%" height="100%" aria-hidden="true">${inner}</svg>`;
  }

  let lastWeatherFxKey = "";

  function renderWeatherFx(kind, isDay) {
    const fx = document.getElementById("weather-fx");
    if (!fx) return;
    const key = `${kind}_${isDay ? 1 : 0}`;
    if (key === lastWeatherFxKey) return;
    lastWeatherFxKey = key;
    fx.innerHTML = "";

    if (kind === "clear" && isDay) {
      fx.innerHTML = `<div class="fx-sun-glow"></div><div class="fx-sun-rays"></div>`;
      return;
    }

    if (kind === "clear" && !isDay) {
      const stars = [
        [8, 12, 2.5, 2.8, 0], [19, 24, 1.8, 3.6, 0.7], [31, 9, 2.2, 3.1, 1.4],
        [44, 18, 1.6, 4.1, 0.4], [56, 11, 2.6, 2.9, 1.9], [68, 22, 1.9, 3.8, 1.1],
        [79, 14, 2.4, 3.3, 2.2], [90, 26, 1.8, 3.7, 0.5], [14, 38, 1.7, 4.0, 1.6],
        [38, 34, 2.1, 3.0, 2.5], [62, 36, 1.6, 3.5, 0.9], [85, 40, 2.0, 3.4, 1.8],
      ];
      fx.innerHTML = stars.map(([l, t, sz, dur, del]) =>
        `<span class="fx-star" style="left:${l}%;top:${t}%;width:${sz}px;height:${sz}px;--dur:${dur}s;--delay:${del}s"></span>`
      ).join("");
      return;
    }

    if (kind === "rain" || kind === "sleet" || kind === "storm") {
      let html = "";
      for (let i = 0; i < 18; i++) {
        const left = ((i * 5.8 + (i % 3) * 1.9) % 98).toFixed(1);
        const dur = (0.85 + (i % 5) * 0.14).toFixed(2);
        const delay = -((i * 0.23) % 1.4).toFixed(2);
        const len = 18 + (i % 4) * 6;
        html += `<span class="fx-rain-drop" style="left:${left}%;--dur:${dur}s;--delay:${delay}s;--len:${len}px"></span>`;
      }
      if (kind === "storm") html += `<div class="fx-lightning"></div>`;
      fx.innerHTML = html;
      return;
    }

    if (kind === "snow") {
      let html = "";
      for (let i = 0; i < 18; i++) {
        const left = ((i * 5.6 + (i % 4) * 1.5) % 96 + 2).toFixed(1);
        const size = (3 + (i % 4) * 1.3).toFixed(1);
        const dur = (4.8 + (i % 5) * 0.95).toFixed(2);
        const delay = -((i * 0.55) % 6.5).toFixed(2);
        const drift = ((i % 2 === 0 ? 1 : -1) * (12 + (i % 4) * 7));
        html += `<span class="fx-snow-flake" style="left:${left}%;width:${size}px;height:${size}px;--dur:${dur}s;--delay:${delay}s;--drift:${drift}px"></span>`;
      }
      fx.innerHTML = html;
      return;
    }

    if (kind === "fog") {
      fx.innerHTML = `
        <div class="fx-fog-band" style="top:14%;height:26px;--dur:13s;--delay:0s"></div>
        <div class="fx-fog-band" style="top:34%;height:34px;--dur:17s;--delay:-4s"></div>
        <div class="fx-fog-band" style="top:56%;height:24px;--dur:15s;--delay:-8s"></div>`;
      return;
    }

    // Partly cloudy / overcast: gentle drifting atmospheric wisps (+ soft glow if partly sunny)
    fx.innerHTML =
      (kind === "partly" && isDay ? `<div class="fx-sun-glow"></div>` : "") +
      `<div class="fx-cloud-band" style="top:10%;width:44%;height:34px;--dur:26s;--delay:-4s"></div>
       <div class="fx-cloud-band" style="top:28%;width:52%;height:42px;--dur:34s;--delay:-16s"></div>
       <div class="fx-cloud-band" style="top:46%;width:38%;height:28px;--dur:29s;--delay:-22s"></div>`;
  }

  function formatTemp(celsius) {
    if (celsius == null || Number.isNaN(celsius)) return "--°";
    const val = settings.unit === "F" ? (celsius * 9) / 5 + 32 : celsius;
    return `${Math.round(val)}°`;
  }

  function formatHour12(isoDateTime) {
    const hh = parseInt(String(isoDateTime || "").slice(11, 13), 10);
    if (Number.isNaN(hh)) return "--";
    const suffix = hh >= 12 ? "PM" : "AM";
    return `${hh % 12 || 12} ${suffix}`;
  }

  function renderWeather(data) {
    if (!data || !data.current || !data.daily) return;
    const cur = data.current;
    const daily = data.daily;
    const [desc, kind] = WMO_MAP[cur.weather_code] || ["Fair", "partly"];

    document.getElementById("weather-city-label").textContent = `Weather · ${settings.city || "Local"}`;
    document.getElementById("weather-icon").innerHTML = weatherSvg(kind, cur.is_day, true);
    renderWeatherFx(kind, cur.is_day);
    document.getElementById("weather-temp").textContent = formatTemp(cur.temperature_2m);
    document.getElementById("weather-desc").textContent = desc;
    document.getElementById("metric-feels").textContent = formatTemp(cur.apparent_temperature);
    document.getElementById("metric-hilo").textContent =
      `${formatTemp(daily.temperature_2m_max[0])}/${formatTemp(daily.temperature_2m_min[0])}`;

    const windVal = settings.unit === "F"
      ? `${Math.round(cur.wind_speed_10m * 0.621371)} mph`
      : `${Math.round(cur.wind_speed_10m)} km/h`;
    document.getElementById("metric-wind").textContent = windVal;
    document.getElementById("metric-humidity").textContent = `${Math.round(cur.relative_humidity_2m)}%`;

    // Next 6 hours forecast
    const hourlyStrip = document.getElementById("hourly-strip");
    if (hourlyStrip && data.hourly && Array.isArray(data.hourly.time)) {
      hourlyStrip.innerHTML = "";
      const hTimes = data.hourly.time;
      // Start at the first hourly slot strictly after current.time
      let startIdx = hTimes.findIndex((t) => t > cur.time);
      if (startIdx === -1) startIdx = 0;

      const count = Math.min(6, hTimes.length - startIdx);
      for (let offset = 0; offset < count; offset++) {
        const idx = startIdx + offset;
        const [, hKind] = WMO_MAP[data.hourly.weather_code[idx]] || ["Fair", "partly"];
        const isDay = data.hourly.is_day ? data.hourly.is_day[idx] : 1;
        const precip = data.hourly.precipitation_probability
          ? data.hourly.precipitation_probability[idx]
          : null;

        const item = document.createElement("div");
        item.className = "hourly-item";
        item.innerHTML = `
          <span class="hourly-time">${formatHour12(hTimes[idx])}</span>
          <div class="hourly-icon">${weatherSvg(hKind, isDay)}</div>
          <span class="hourly-temp">${formatTemp(data.hourly.temperature_2m[idx])}</span>
          <span class="hourly-precip${precip >= 20 ? " likely" : ""}">${precip != null ? precip + "%" : ""}</span>
        `;
        hourlyStrip.appendChild(item);
      }
    }

    // 3-day upcoming forecast (indices 1..3)
    const strip = document.getElementById("forecast-strip");
    strip.innerHTML = "";
    for (let i = 1; i <= 3; i++) {
      if (!daily.time[i]) break;
      const d = new Date(daily.time[i] + "T12:00:00");
      const dayName = d.toLocaleDateString("en-US", { weekday: "short" });
      const [, fKind] = WMO_MAP[daily.weather_code[i]] || ["Fair", "partly"];
      const precip = daily.precipitation_probability_max ? daily.precipitation_probability_max[i] : null;

      const card = document.createElement("div");
      card.className = "forecast-day";
      card.innerHTML = `
        <div class="forecast-left">
          <span class="forecast-name">${dayName}</span>
          <span class="forecast-rain">${precip != null ? precip + "%" : ""}</span>
        </div>
        <div class="forecast-right">
          <div class="forecast-icon">${weatherSvg(fKind, 1)}</div>
          <div class="forecast-temps">
            <span class="forecast-hi">${formatTemp(daily.temperature_2m_max[i])}</span>
            <span class="forecast-lo">${formatTemp(daily.temperature_2m_min[i])}</span>
          </div>
        </div>
      `;
      strip.appendChild(card);
    }
  }

  async function fetchWeather() {
    const lat = Number(settings.lat) || DEFAULT_SETTINGS.lat;
    const lon = Number(settings.lon) || DEFAULT_SETTINGS.lon;
    // Weather is proxied by the Worker so the tablet never calls Open-Meteo directly.
    const url = `/api/weather?lat=${encodeURIComponent(lat)}&lon=${encodeURIComponent(lon)}`;

    try {
      const data = await fetchJson(url);
      saveJsonCache(STORAGE_KEY_WEATHER, data);
      renderWeather(data);
      const now = getNow();
      const hh = now.getHours() % 12 || 12;
      const mm = String(now.getMinutes()).padStart(2, "0");
      const ap = now.getHours() >= 12 ? "PM" : "AM";
      document.getElementById("weather-updated").textContent = `Updated ${hh}:${mm} ${ap}`;
    } catch {
      const cached = loadJsonCache(STORAGE_KEY_WEATHER);
      if (cached) {
        renderWeather(cached);
        document.getElementById("weather-updated").textContent = "Cached";
      } else {
        document.getElementById("weather-desc").textContent = "Weather offline";
        document.getElementById("weather-updated").textContent = "Offline";
      }
    }
  }

  /* ── SCREEN WAKE LOCK (KEEPS TABLET SCREEN AWAKE) ────────────── */
  async function requestWakeLock() {
    const el = document.getElementById("wake-status");
    if (!("wakeLock" in navigator)) {
      el.textContent = "Tip: Use Kiosk / Stay Awake";
      return;
    }
    try {
      wakeLockSentinel = await navigator.wakeLock.request("screen");
      el.textContent = "Screen Wake: Active";
      wakeLockSentinel.addEventListener("release", () => {
        el.textContent = "Screen Wake: Paused";
      });
    } catch {
      el.textContent = "Tap screen to keep awake";
    }
  }

  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") {
      requestWakeLock();
    }
  });

  /* ── UI CONTROLS & SETTINGS MODAL ────────────────────────────── */
  let toastTimer = null;

  function applyTheme(themeId, announce = false) {
    const theme = THEMES.find((t) => t.id === themeId) || THEMES[0];
    document.documentElement.setAttribute("data-theme", theme.id);
    const meta = document.getElementById("meta-theme-color");
    if (meta) meta.setAttribute("content", theme.metaColor);
    if (announce) {
      const toast = document.getElementById("theme-toast");
      if (toast) {
        toast.textContent = `Theme: ${theme.label}`;
        toast.classList.add("show");
        clearTimeout(toastTimer);
        toastTimer = setTimeout(() => toast.classList.remove("show"), 1600);
      }
    }
  }

  function applyVisualSettings() {
    applyTheme(settings.theme, false);
    document.body.classList.toggle("hide-seconds", !settings.showSeconds);
    document.body.classList.toggle("no-wx-anim", settings.weatherAnimations === false);
    lastRenderedDateKey = ""; // force date re-render
  }

  document.getElementById("btn-theme").addEventListener("click", () => {
    const idx = THEMES.findIndex((t) => t.id === settings.theme);
    const next = THEMES[(idx + 1) % THEMES.length];
    settings.theme = next.id;
    saveJsonCache(STORAGE_KEY_SETTINGS, settings);
    applyTheme(next.id, true);
  });

  const modal = document.getElementById("settings-modal");

  document.getElementById("btn-settings").addEventListener("click", () => {
    document.getElementById("set-theme").value = settings.theme || "midnight";
    document.getElementById("set-city").value = settings.city;
    document.getElementById("set-lat").value = settings.lat;
    document.getElementById("set-lon").value = settings.lon;
    document.getElementById("set-unit").value = settings.unit;
    document.getElementById("set-seconds").checked = settings.showSeconds;
    document.getElementById("set-calgary-tz").checked = settings.calgaryTzLock;
    document.getElementById("set-wx-anim").checked = settings.weatherAnimations !== false;
    document.getElementById("set-night-dim").checked = settings.nightDim;
    modal.classList.add("open");
  });

  // Live preview when picking a theme in the dropdown
  document.getElementById("set-theme").addEventListener("change", (e) => {
    applyTheme(e.target.value, false);
  });

  function closeSettingsModal() {
    applyTheme(settings.theme, false); // revert if user cancelled after previewing
    modal.classList.remove("open");
  }

  document.getElementById("btn-close-settings").addEventListener("click", closeSettingsModal);

  modal.addEventListener("click", (e) => {
    if (e.target === modal) closeSettingsModal();
  });

  document.getElementById("btn-save-settings").addEventListener("click", () => {
    settings = {
      theme: document.getElementById("set-theme").value || "midnight",
      city: document.getElementById("set-city").value.trim() || "Calgary",
      lat: parseFloat(document.getElementById("set-lat").value) || DEFAULT_SETTINGS.lat,
      lon: parseFloat(document.getElementById("set-lon").value) || DEFAULT_SETTINGS.lon,
      unit: document.getElementById("set-unit").value,
      showSeconds: document.getElementById("set-seconds").checked,
      calgaryTzLock: document.getElementById("set-calgary-tz").checked,
      weatherAnimations: document.getElementById("set-wx-anim").checked,
      nightDim: document.getElementById("set-night-dim").checked,
    };
    saveJsonCache(STORAGE_KEY_SETTINGS, settings);
    applyVisualSettings();
    fetchWeather();
    modal.classList.remove("open");
  });

  document.getElementById("btn-fullscreen").addEventListener("click", () => {
    if (!document.fullscreenElement) {
      document.documentElement.requestFullscreen?.().catch(() => {});
    } else {
      document.exitFullscreen?.().catch(() => {});
    }
    requestWakeLock();
  });

  document.getElementById("btn-refresh").addEventListener("click", () => {
    fetchWeather();
    if (navigator.onLine) {
      location.reload();
    }
  });

  /* ── 12-MONTH TIMETABLE MODAL (CURRENT MONTH + 11 MORE) ──────── */
  const monthlyModal = document.getElementById("monthly-modal");
  const MONTHS_FULL = [
    "January", "February", "March", "April", "May", "June",
    "July", "August", "September", "October", "November", "December",
  ];
  const MONTHS_SHORT = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  const DOW_SHORT = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

  let monthlyOffset = 0; // 0 = current month, 1..11 = next 11 months
  let monthlyMode = "iqamah"; // "iqamah" | "adhan"

  function getHorizonMonth(offset) {
    const now = getNow();
    const d = new Date(now.getFullYear(), now.getMonth() + offset, 1);
    return { year: d.getFullYear(), month: d.getMonth() };
  }

  function renderMonthlyModal(scrollToToday = false) {
    if (!salahSchedule || !iqamahSchedule) return;
    rebuildScheduleIndex();

    const now = getNow();
    const todayIso = toIsoDate(now);
    const { year, month } = getHorizonMonth(monthlyOffset);

    document.getElementById("monthly-heading").textContent = `${MONTHS_FULL[month]} ${year}`;

    // Render 12-month quick selector strip (current month + 11 upcoming)
    const pillsEl = document.getElementById("month-pills");
    pillsEl.innerHTML = "";
    for (let i = 0; i < 12; i++) {
      const hm = getHorizonMonth(i);
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "month-pill" + (i === monthlyOffset ? " active" : "");
      btn.innerHTML = `${MONTHS_SHORT[hm.month]}<small>'${String(hm.year).slice(-2)}</small>`;
      btn.addEventListener("click", () => {
        monthlyOffset = i;
        renderMonthlyModal(i === 0);
      });
      pillsEl.appendChild(btn);
    }

    // Table header
    const thead = document.getElementById("monthly-thead");
    const isAdhan = monthlyMode === "adhan";
    thead.innerHTML = isAdhan
      ? "<tr><th>Date</th><th>Fajr</th><th>Sunrise</th><th>Dhuhr</th><th>Asr</th><th>Maghrib</th><th>Isha</th></tr>"
      : "<tr><th>Date</th><th>Fajr</th><th>Dhuhr</th><th>Asr</th><th>Maghrib</th><th>Isha</th></tr>";

    // Table rows for every day of selected month
    const tbody = document.getElementById("monthly-tbody");
    tbody.innerHTML = "";
    const daysInMonth = new Date(year, month + 1, 0).getDate();
    let projectedDays = 0;
    let projectedFrom = null;
    let todayRowEl = null;

    for (let day = 1; day <= daysInMonth; day++) {
      const d = new Date(year, month, day);
      const iso = `${year}-${String(month + 1).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
      const entry = lookupScheduleForIso(iso);
      if (entry && entry.projectedFromYear) {
        projectedDays++;
        projectedFrom = entry.projectedFromYear;
      }

      const tr = document.createElement("tr");
      if (iso === todayIso) {
        tr.classList.add("is-today");
        todayRowEl = tr;
      }
      if (d.getDay() === 0 && day > 1) tr.classList.add("week-start");
      if (d.getDay() === 5) tr.classList.add("is-friday");

      const sRec = entry ? entry.salah : null;
      const iRec = entry ? entry.iqamah : null;

      let cells = `<td>${day}<span class="dow">${DOW_SHORT[d.getDay()]}</span></td>`;
      if (isAdhan) {
        for (const k of ["fajr", "sunrise", "zuhr", "asr", "maghrib", "isha"]) {
          cells += `<td>${escapeHtml(sRec ? sRec[k] : "—")}</td>`;
        }
      } else {
        for (const p of PRAYER_KEYS) {
          const val = iRec ? resolveIqamahTime(iRec[p.key], sRec ? sRec[p.key] : "") : "—";
          cells += `<td>${escapeHtml(val)}</td>`;
        }
      }
      tr.innerHTML = cells;
      tbody.appendChild(tr);
    }

    // Coverage & projection status notes
    const covEl = document.getElementById("monthly-coverage");
    if (scheduleCoverage && scheduleCoverage.start) {
      covEl.textContent = `Cached from iqamah.ca: ${scheduleCoverage.start} to ${scheduleCoverage.end} (${scheduleCoverage.days} days)`;
    }
    const modeNoteEl = document.getElementById("monthly-mode-note");
    if (projectedDays > 0 && projectedFrom) {
      modeNoteEl.innerHTML = `<span class="warn">Projected from ${projectedFrom} schedule until ${year} is published</span>`;
    } else {
      modeNoteEl.textContent = isAdhan ? "Official Adhan / Salah times" : "Official resolved Iqamah times";
    }

    // Scroll to top or today's row
    const scrollBox = document.getElementById("monthly-scroll");
    if (scrollToToday && todayRowEl) {
      requestAnimationFrame(() => todayRowEl.scrollIntoView({ block: "center" }));
    } else {
      scrollBox.scrollTop = 0;
    }
  }

  document.getElementById("btn-monthly").addEventListener("click", () => {
    monthlyOffset = 0;
    monthlyModal.classList.add("open");
    renderMonthlyModal(true);
  });

  document.getElementById("btn-close-monthly").addEventListener("click", () => {
    monthlyModal.classList.remove("open");
  });

  monthlyModal.addEventListener("click", (e) => {
    if (e.target === monthlyModal) monthlyModal.classList.remove("open");
  });

  document.getElementById("btn-month-prev").addEventListener("click", () => {
    monthlyOffset = (monthlyOffset + 11) % 12;
    renderMonthlyModal(monthlyOffset === 0);
  });

  document.getElementById("btn-month-next").addEventListener("click", () => {
    monthlyOffset = (monthlyOffset + 1) % 12;
    renderMonthlyModal(monthlyOffset === 0);
  });

  document.querySelectorAll(".seg-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      monthlyMode = btn.dataset.mode;
      document.querySelectorAll(".seg-btn").forEach((b) => b.classList.toggle("active", b === btn));
      renderMonthlyModal(false);
    });
  });

  /* ── BOOTSTRAP & PERIODIC REFRESH ────────────────────────────── */
  applyVisualSettings();

  // Render cached weather & prayer times immediately for instant startup
  const cachedWeather = loadJsonCache(STORAGE_KEY_WEATHER);
  if (cachedWeather) renderWeather(cachedWeather);
  if (salahSchedule && iqamahSchedule) {
    rebuildScheduleIndex();
    setIqamahStatus("cached", "iqamah.ca · Syncing…");
  }

  updateClock();
  fetchIqamahData();
  fetchWeather();
  requestWakeLock();

  // Refresh weather every 15 minutes (and right away if Wi-Fi reconnects)
  setInterval(fetchWeather, 15 * 60 * 1000);
  window.addEventListener("online", fetchWeather);

  // Register offline shell service worker (enables Android Chrome PWA install)
  if ("serviceWorker" in navigator && (location.protocol === "https:" || location.hostname === "localhost")) {
    navigator.serviceWorker.register("./sw.js").catch(() => {});
  }

  // Reload once every 6 hours (only when online) to pick up any iqamah.ca schedule updates
  setInterval(() => {
    if (navigator.onLine) {
      location.reload();
    }
  }, 6 * 60 * 60 * 1000);
})();
