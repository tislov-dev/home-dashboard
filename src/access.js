// Verifies the Cloudflare Access application token on every request, so the
// dashboard stays closed even if Access is misconfigured, switched off, or the
// Worker is reached on a hostname Access does not cover (workers.dev, previews).
//
// ctx.access is not available to Workers that use Static Assets, so the
// Cf-Access-Jwt-Assertion header is validated directly, as Cloudflare's
// documentation recommends.

import { createRemoteJWKSet, jwtVerify } from "jose";

const jwksByTeam = new Map();

function teamJwks(teamDomain) {
  let jwks = jwksByTeam.get(teamDomain);
  if (!jwks) {
    jwks = createRemoteJWKSet(new URL("/cdn-cgi/access/certs", teamDomain));
    jwksByTeam.set(teamDomain, jwks);
  }
  return jwks;
}

const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);

/**
 * Returns { ok: true, identity } or { ok: false, status, reason }.
 * Fails closed: without TEAM_DOMAIN and ACCESS_AUD every request is refused.
 */
export async function verifyAccess(request, env, jwksFor = teamJwks) {
  const url = new URL(request.url);

  // Local development only: wrangler dev on localhost with an explicit opt-in.
  if (env.ACCESS_DEV_BYPASS === "true" && LOCAL_HOSTS.has(url.hostname)) {
    return { ok: true, identity: { email: "local-dev" } };
  }

  const teamDomain = (env.TEAM_DOMAIN || "").replace(/\/+$/, "");
  const audience = env.ACCESS_AUD || "";
  if (!teamDomain || !audience || !teamDomain.startsWith("https://")) {
    return { ok: false, status: 500, reason: "Access is not configured" };
  }

  const token = request.headers.get("Cf-Access-Jwt-Assertion");
  if (!token) return { ok: false, status: 403, reason: "Missing Access token" };

  try {
    const { payload } = await jwtVerify(token, jwksFor(teamDomain), {
      issuer: teamDomain,
      audience,
      algorithms: ["RS256"],
      requiredClaims: ["exp", "iat"],
      clockTolerance: 60,
    });
    return { ok: true, identity: { email: payload.email || payload.sub || "unknown" } };
  } catch {
    return { ok: false, status: 403, reason: "Invalid Access token" };
  }
}
