import { test } from "node:test";
import assert from "node:assert/strict";
import { parseScheduleFile } from "../src/prayer.js";

function makeFile(name, extraLines = []) {
  const lines = [];
  for (let d = 1; d <= 31; d++) {
    const day = String(d).padStart(2, "0");
    lines.push(`  "2026-01-${day}": { fajr: "7:20 AM", zuhr: "1:00 PM", asr: "3:00 PM", maghrib: "Sunset+ 10 min", isha: "7:30 PM" },`);
  }
  return [
    "/*",
    " * DATA FILE",
    " */",
    "",
    `const ${name} = {`,
    ...lines,
    ...extraLines,
    "};",
    "",
  ].join("\r\n");
}

test("parses iqamah.ca schedule files without executing them", () => {
  const s = parseScheduleFile(makeFile("IQAMAH_SCHEDULE"), "IQAMAH_SCHEDULE");
  assert.equal(Object.keys(s).length, 31);
  assert.deepEqual(s["2026-01-05"], {
    fajr: "7:20 AM", zuhr: "1:00 PM", asr: "3:00 PM", maghrib: "Sunset+ 10 min", isha: "7:30 PM",
  });
});

test("drops values and keys that are not plain prayer times", () => {
  const evil = [
    `  "2026-02-01": { fajr: "<img src=x onerror=alert(1)>", zuhr: "1:00 PM", __proto__: "x", onload: "1:00 PM" },`,
    `  "2026-02-02": { fajr: "7:00 AM" }, alert(document.cookie), {`,
  ];
  const s = parseScheduleFile(makeFile("SALAH_SCHEDULE", evil), "SALAH_SCHEDULE");
  assert.deepEqual(s["2026-02-01"], { zuhr: "1:00 PM" });
  assert.equal(s["2026-02-02"], undefined);
  for (const rec of Object.values(s)) {
    for (const v of Object.values(rec)) assert.match(v, /^[A-Za-z0-9:+ .-]+$/);
  }
});

test("rejects files that are missing or nearly empty", () => {
  assert.throws(() => parseScheduleFile("const OTHER = {};", "SALAH_SCHEDULE"));
  assert.throws(() => parseScheduleFile('const SALAH_SCHEDULE = {\n "2026-01-01": { fajr: "1:00 AM" },\n};', "SALAH_SCHEDULE"));
});
