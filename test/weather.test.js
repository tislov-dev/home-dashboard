import { test } from "node:test";
import assert from "node:assert/strict";
import { parseCoordinates, buildWeatherUrl, sanitizeWeather } from "../src/weather.js";

test("validates and rounds coordinates", () => {
  assert.deepEqual(parseCoordinates(new URLSearchParams("lat=51.0447&lon=-114.0719")), { lat: 51.04, lon: -114.07 });
  assert.equal(parseCoordinates(new URLSearchParams("lat=91&lon=0")), null);
  assert.equal(parseCoordinates(new URLSearchParams("lat=abc&lon=0")), null);
  assert.equal(parseCoordinates(new URLSearchParams("lat=1")), null);
});

test("only ever calls Open-Meteo", () => {
  const url = new URL(buildWeatherUrl({ lat: 51.04, lon: -114.07 }));
  assert.equal(url.origin, "https://api.open-meteo.com");
  assert.equal(url.searchParams.get("latitude"), "51.04");
});

test("strips unexpected fields and non-numeric values", () => {
  const out = sanitizeWeather({
    current: { time: "2026-12-14T09:00", temperature_2m: -5.2, weather_code: 3, is_day: 1, evil: "<b>" },
    hourly: { time: ["2026-12-14T10:00", "<script>"], temperature_2m: [-4, "<img>"], weather_code: [3, 3],
      precipitation_probability: ["<svg onload=1>", 10], is_day: [1, 1] },
    daily: { time: ["2026-12-14"], weather_code: [3], temperature_2m_max: [1], temperature_2m_min: [-8],
      precipitation_probability_max: [20] },
    extra: "dropped",
  });
  assert.equal(out.current.evil, undefined);
  assert.equal(out.extra, undefined);
  assert.deepEqual(out.hourly.time, ["2026-12-14T10:00", null]);
  assert.deepEqual(out.hourly.temperature_2m, [-4, null]);
  assert.deepEqual(out.hourly.precipitation_probability, [null, 10]);
});
