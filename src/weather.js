// Server-side Open-Meteo proxy. The tablet only talks to its own origin, the
// coordinates are validated and rounded, and the response is reduced to the
// numeric fields the dashboard renders.

const CURRENT = ["temperature_2m", "apparent_temperature", "weather_code", "wind_speed_10m", "relative_humidity_2m", "is_day"];
const HOURLY = ["temperature_2m", "weather_code", "precipitation_probability", "is_day"];
const DAILY = ["weather_code", "temperature_2m_max", "temperature_2m_min", "precipitation_probability_max"];
const TIME_RE = /^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2})?$/;

export function parseCoordinates(searchParams) {
  const lat = Number(searchParams.get("lat"));
  const lon = Number(searchParams.get("lon"));
  if (!searchParams.has("lat") || !searchParams.has("lon")) return null;
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null;
  if (lat < -90 || lat > 90 || lon < -180 || lon > 180) return null;
  // Two decimals (~1 km) is plenty for weather and keeps the location coarse.
  return { lat: Math.round(lat * 100) / 100, lon: Math.round(lon * 100) / 100 };
}

export function buildWeatherUrl({ lat, lon }) {
  const p = new URLSearchParams({
    latitude: String(lat),
    longitude: String(lon),
    current: CURRENT.join(","),
    hourly: HOURLY.join(","),
    daily: DAILY.join(","),
    timezone: "auto",
    forecast_days: "4",
    forecast_hours: "8",
  });
  return `https://api.open-meteo.com/v1/forecast?${p}`;
}

const num = (v) => (typeof v === "number" && Number.isFinite(v) ? v : null);
const time = (v) => (typeof v === "string" && TIME_RE.test(v) ? v : null);

function pickSeries(block, fields) {
  if (!block || !Array.isArray(block.time)) return null;
  const out = { time: block.time.slice(0, 48).map(time) };
  for (const f of fields) {
    out[f] = Array.isArray(block[f]) ? block[f].slice(0, 48).map(num) : [];
  }
  return out;
}

export function sanitizeWeather(data) {
  if (!data || typeof data !== "object" || !data.current) {
    throw new Error("Unexpected weather payload");
  }
  const current = { time: time(data.current.time) };
  for (const f of CURRENT) current[f] = num(data.current[f]);
  return {
    current,
    hourly: pickSeries(data.hourly, HOURLY),
    daily: pickSeries(data.daily, DAILY),
  };
}

export async function fetchWeather(coords, fetchImpl = fetch) {
  const res = await fetchImpl(buildWeatherUrl(coords), { cf: { cacheTtl: 600 } });
  if (!res.ok) throw new Error(`Open-Meteo returned ${res.status}`);
  return sanitizeWeather(await res.json());
}
