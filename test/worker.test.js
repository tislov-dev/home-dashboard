import { test } from "node:test";
import assert from "node:assert/strict";
import { generateKeyPair, SignJWT, createLocalJWKSet, exportJWK } from "jose";
import { handleRequest } from "../src/index.js";

const TEAM = "https://example-team.cloudflareaccess.com";
const AUD = "test-aud";
const env = (extra = {}) => ({
  TEAM_DOMAIN: TEAM,
  ACCESS_AUD: AUD,
  ASSETS: { fetch: async () => new Response("<!doctype html>", { headers: { "Content-Type": "text/html" } }) },
  ...extra,
});
const ctx = { waitUntil() {} };

const { publicKey, privateKey } = await generateKeyPair("RS256");
const jwk = { ...(await exportJWK(publicKey)), kid: "k1", alg: "RS256" };
const jwksFor = () => createLocalJWKSet({ keys: [jwk] });

const sign = (claims = {}, opts = {}) =>
  new SignJWT({ email: "me@example.com", ...claims })
    .setProtectedHeader({ alg: "RS256", kid: "k1" })
    .setIssuer(opts.iss || TEAM)
    .setAudience(opts.aud || AUD)
    .setIssuedAt()
    .setExpirationTime(opts.exp || "1h")
    .sign(privateKey);

const deps = {
  jwksFor,
  cache: null,
  fetchPrayerSchedules: async () => ({ salah: { "2026-01-01": { fajr: "7:00 AM" } }, iqamah: {}, fetchedAt: new Date().toISOString() }),
  fetchWeather: async () => ({ current: {}, hourly: null, daily: null }),
};

const req = (path, headers = {}) => new Request(`https://dash.example.com${path}`, { headers });

test("refuses requests without an Access token", async () => {
  const res = await handleRequest(req("/"), env(), ctx, deps);
  assert.equal(res.status, 403);
});

test("refuses tokens for another app, issuer, or that are expired", async () => {
  for (const token of [
    await sign({}, { aud: "other-app" }),
    await sign({}, { iss: "https://evil.cloudflareaccess.com" }),
    await sign({}, { exp: Math.floor(Date.now() / 1000) - 3600 }),
    "not-a-jwt",
  ]) {
    const res = await handleRequest(req("/", { "Cf-Access-Jwt-Assertion": token }), env(), ctx, deps);
    assert.equal(res.status, 403);
  }
});

test("fails closed when Access is not configured", async () => {
  const token = await sign();
  const res = await handleRequest(req("/", { "Cf-Access-Jwt-Assertion": token }), env({ TEAM_DOMAIN: "", ACCESS_AUD: "" }), ctx, deps);
  assert.equal(res.status, 500);
});

test("dev bypass only works on localhost", async () => {
  const remote = await handleRequest(req("/"), env({ ACCESS_DEV_BYPASS: "true" }), ctx, deps);
  assert.equal(remote.status, 403);
  const local = await handleRequest(new Request("http://localhost:8787/"), env({ ACCESS_DEV_BYPASS: "true" }), ctx, deps);
  assert.equal(local.status, 200);
});

test("serves assets and API with security headers when authenticated", async () => {
  const headers = { "Cf-Access-Jwt-Assertion": await sign() };
  const page = await handleRequest(req("/", headers), env(), ctx, deps);
  assert.equal(page.status, 200);
  assert.match(page.headers.get("Content-Security-Policy"), /script-src 'self'/);
  assert.match(page.headers.get("Content-Security-Policy"), /frame-ancestors 'none'/);
  assert.equal(page.headers.get("X-Content-Type-Options"), "nosniff");
  assert.match(page.headers.get("Cache-Control"), /private/);

  const prayer = await handleRequest(req("/api/prayer-times", headers), env(), ctx, deps);
  assert.equal(prayer.status, 200);
  assert.equal((await prayer.json()).salah["2026-01-01"].fajr, "7:00 AM");

  const badWeather = await handleRequest(req("/api/weather?lat=x&lon=1", headers), env(), ctx, deps);
  assert.equal(badWeather.status, 400);

  const post = await handleRequest(new Request("https://dash.example.com/api/weather", { method: "POST", headers }), env(), ctx, deps);
  assert.equal(post.status, 405);
});
