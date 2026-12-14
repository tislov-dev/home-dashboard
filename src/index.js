import { verifyAccess } from "./access.js";
import { withSecurityHeaders } from "./headers.js";
import { fetchPrayerSchedules } from "./prayer.js";
import { parseCoordinates, fetchWeather } from "./weather.js";

const PRAYER_CACHE_KEY = "https://home-dashboard.internal/cache/prayer-times-v1";
const PRAYER_FRESH_MS = 60 * 60 * 1000; // refresh from iqamah.ca hourly
const PRAYER_KEEP_S = 7 * 24 * 60 * 60; // keep a stale copy for a week

function json(body, status = 200, cacheControl = "private, no-cache") {
  return withSecurityHeaders(
    new Response(JSON.stringify(body), {
      status,
      headers: { "Content-Type": "application/json; charset=utf-8" },
    }),
    { cacheControl },
  );
}

function textError(status, message) {
  return withSecurityHeaders(
    new Response(message, { status, headers: { "Content-Type": "text/plain; charset=utf-8" } }),
    { cacheControl: "no-store" },
  );
}

async function handlePrayerTimes(ctx, deps) {
  const cache = deps.cache;
  const key = new Request(PRAYER_CACHE_KEY);
  const cached = cache ? await cache.match(key) : null;
  const cachedBody = cached ? await cached.json() : null;
  const age = cachedBody ? Date.now() - Date.parse(cachedBody.fetchedAt) : Infinity;

  if (cachedBody && age < PRAYER_FRESH_MS) return json(cachedBody);

  try {
    const fresh = await deps.fetchPrayerSchedules();
    if (cache) {
      const stored = new Response(JSON.stringify(fresh), {
        headers: { "Content-Type": "application/json", "Cache-Control": `max-age=${PRAYER_KEEP_S}` },
      });
      ctx.waitUntil(cache.put(key, stored));
    }
    return json(fresh);
  } catch (err) {
    console.error("prayer-times upstream failed", String(err));
    if (cachedBody) return json({ ...cachedBody, stale: true });
    return json({ error: "Prayer times are unavailable" }, 502);
  }
}

async function handleWeather(url, deps) {
  const coords = parseCoordinates(url.searchParams);
  if (!coords) return json({ error: "lat and lon are required" }, 400, "no-store");
  try {
    return json(await deps.fetchWeather(coords), 200, "private, max-age=300");
  } catch (err) {
    console.error("weather upstream failed", String(err));
    return json({ error: "Weather is unavailable" }, 502, "no-store");
  }
}

export async function handleRequest(request, env, ctx, deps) {
  const auth = await verifyAccess(request, env, deps.jwksFor);
  if (!auth.ok) return textError(auth.status, auth.reason);

  const url = new URL(request.url);
  if (url.pathname.startsWith("/api/")) {
    if (request.method !== "GET") return textError(405, "Method not allowed");
    if (url.pathname === "/api/prayer-times") return handlePrayerTimes(ctx, deps);
    if (url.pathname === "/api/weather") return handleWeather(url, deps);
    return textError(404, "Not found");
  }

  if (request.method !== "GET" && request.method !== "HEAD") {
    return textError(405, "Method not allowed");
  }
  const asset = await env.ASSETS.fetch(request);
  return withSecurityHeaders(asset);
}

export default {
  fetch(request, env, ctx) {
    return handleRequest(request, env, ctx, {
      cache: typeof caches !== "undefined" ? caches.default : null,
      fetchPrayerSchedules: () => fetchPrayerSchedules(),
      fetchWeather: (coords) => fetchWeather(coords),
    });
  },
};
