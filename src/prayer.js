// Fetches iqamah.ca's schedule data files server-side and turns them into
// plain JSON. The files are JavaScript ("const SALAH_SCHEDULE = { ... };"),
// so they are parsed line by line with strict patterns and never executed.
// Anything that does not match the expected shape is dropped.

export const IQAMAH_SOURCES = {
  salah: { url: "https://iqamah.ca/salahschedule.js", name: "SALAH_SCHEDULE" },
  iqamah: { url: "https://iqamah.ca/schedule.js", name: "IQAMAH_SCHEDULE" },
};

const ALLOWED_FIELDS = new Set(["fajr", "sunrise", "zuhr", "asr", "maghrib", "isha"]);
// Times look like "7:20 AM", offsets like "Sunset+ 10 min" or "Fajr+ 5 min".
const VALUE_RE = /^[A-Za-z0-9:+ .-]{1,32}$/;
const ENTRY_RE = /^\s*["']?(\d{4}-\d{2}-\d{2})["']?\s*:\s*\{(.*)\}\s*,?\s*$/;
const FIELD_RE = /["']?([a-z]+)["']?\s*:\s*"([^"\\]*)"/g;

export function parseScheduleFile(source, constName) {
  const text = String(source || "");
  const start = text.search(new RegExp(`\\bconst\\s+${constName}\\s*=\\s*\\{`));
  if (start === -1) throw new Error(`${constName} not found`);
  const end = text.indexOf("};", start);
  if (end === -1) throw new Error(`${constName} is not terminated`);

  const body = text.slice(text.indexOf("{", start) + 1, end);
  const schedule = {};
  for (const line of body.split(/\r?\n/)) {
    const m = ENTRY_RE.exec(line);
    if (!m) continue;
    const record = {};
    for (const [, key, value] of m[2].matchAll(FIELD_RE)) {
      const v = value.trim();
      if (ALLOWED_FIELDS.has(key) && VALUE_RE.test(v)) record[key] = v;
    }
    if (Object.keys(record).length > 0) schedule[m[1]] = record;
  }

  if (Object.keys(schedule).length < 28) {
    throw new Error(`${constName} has too few entries`);
  }
  return schedule;
}

export async function fetchPrayerSchedules(fetchImpl = fetch) {
  const load = async ({ url, name }) => {
    const res = await fetchImpl(url, {
      headers: { "User-Agent": "home-dashboard-worker" },
      cf: { cacheTtl: 3600 },
    });
    if (!res.ok) throw new Error(`${url} returned ${res.status}`);
    return parseScheduleFile(await res.text(), name);
  };
  const [salah, iqamah] = await Promise.all([
    load(IQAMAH_SOURCES.salah),
    load(IQAMAH_SOURCES.iqamah),
  ]);
  return { salah, iqamah, fetchedAt: new Date().toISOString() };
}
