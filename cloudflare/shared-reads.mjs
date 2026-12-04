const database = "https://kuxghmfeqzmrggkuiwys.supabase.co";
const frontend = "https://jaedenguo128.github.io";
const jwksPath = "/auth/v1/.well-known/jwks.json";
const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

const sharedReads = new Map([
  ["/rest/v1/stock_quotes?select=symbol,name,price,base_price,depth,price_24h", 15],
  ["/rest/v1/land_claims?select=country_key,country_name,owner_id,owner_name,paid,area_km2&order=country_key.asc&limit=1000", 10],
  ["/rest/v1/warfare_marches?select=unit_id,owner_id,current_plot_key,target_plot_key,last_step_at,active,mode", 8],
  ["/rest/v1/warfare_assets?select=id,owner_id,kind,plot_key,expires_at&order=id.asc", 10],
]);

const mapDelta = /^\/rest\/v1\/rpc\/warfare_map_delta\?p_since=(?:0|[1-9][0-9]{0,15})$/;
const history = /^\/rest\/v1\/stock_history\?symbol=eq\.(XERG|FERN|BTC|AMMO|XPPL|TXLA|NVDX|MXDF|SPCX|R6S|BMH|FRNW|XIKY|STBX|MCX)&select=price&order=created_at.desc&limit=120$/;

const cors = {
  "access-control-allow-origin": frontend,
  "access-control-expose-headers": "x-xern-cache",
  "cache-control": "private, no-store",
};

function decode(segment) {
  const base64 = segment.replace(/-/g, "+").replace(/_/g, "/");
  return Uint8Array.from(atob(base64), character => character.charCodeAt(0));
}

async function validToken(token, keyset) {
  if (!token || token.length > 8192) return false;

  const parts = token.split(".");
  if (parts.length !== 3 ||
      parts.some(part => !/^[a-zA-Z0-9_-]+$/.test(part))) {
    console.warn("Xern auth: malformed token");
    return false;
  }

  let step = "decode token";
  try {
    const decoder = new TextDecoder();
    const header = JSON.parse(decoder.decode(decode(parts[0])));
    const claims = JSON.parse(decoder.decode(decode(parts[1])));
    const now = Math.floor(Date.now() / 1000);

    if (header.alg !== "ES256" || typeof header.kid !== "string" || header.crit ||
        claims.iss !== database + "/auth/v1" || claims.aud !== "authenticated" ||
        claims.role !== "authenticated" || claims.is_anonymous === true ||
        typeof claims.sub !== "string" || !uuid.test(claims.sub) ||
        !Number.isInteger(claims.exp) || claims.exp <= now ||
        (claims.nbf !== undefined &&
         (!Number.isInteger(claims.nbf) || claims.nbf > now))) {
      console.warn("Xern auth: token claims rejected");
      return false;
    }

    step = "fetch signing keys";
    const jwk = (await keyset()).keys?.find(key =>
      key.kid === header.kid && key.kty === "EC" &&
      key.crv === "P-256" && key.alg === "ES256"
    );
    if (!jwk) {
      console.warn("Xern auth: no matching signing key");
      return false;
    }

    step = "import signing key";
    const publicKey = await crypto.subtle.importKey(
      "jwk", jwk, { name: "ECDSA", namedCurve: "P-256" }, false, ["verify"]
    );

    step = "verify signature";
    const verified = await crypto.subtle.verify(
      { name: "ECDSA", hash: "SHA-256" },
      publicKey,
      decode(parts[2]),
      new TextEncoder().encode(parts[0] + "." + parts[1])
    );
    if (!verified) console.warn("Xern auth: signature did not verify");
    return verified;
  } catch (error) {
    console.warn("Xern auth: verification error", { step, type: error.name });
    return false;
  }
}

function failure(status) {
  return new Response(null, { status, headers: cors });
}

async function readKeys(cache, key) {
  const hit = await cache.match(key);
  if (hit) return hit.json();

  const upstream = await fetch(database + jwksPath, {
    redirect: "manual",
    signal: AbortSignal.timeout(4000),
  });
  if (!upstream.ok) {
    console.warn("Xern auth: signing-key endpoint returned", upstream.status);
    throw new Error("JWKS unavailable");
  }

  const keyset = await upstream.json();
  try {
    await cache.put(key, Response.json(keyset, {
      headers: { "cache-control": "public, max-age=60" },
    }));
  } catch {
    // The fetched keys are still usable if writing to the cache fails.
  }
  return keyset;
}

function playerResponse(response, cacheStatus) {
  return new Response(response.body, {
    headers: {
      ...cors,
      "content-type": "application/json; charset=utf-8",
      "x-xern-cache": cacheStatus,
    },
  });
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    const route = url.pathname + url.search;
    const ttl = sharedReads.get(route) ?? (mapDelta.test(route) ? 3 : history.test(route) ? 30 : 0);
    if (!ttl) return failure(404);

    const origin = request.headers.get("origin");
    if (origin && origin !== frontend) return failure(403);

    if (request.method === "OPTIONS") {
      return new Response(null, {
        status: 204,
        headers: {
          ...cors,
          "access-control-allow-methods": "GET, OPTIONS",
          "access-control-allow-headers": "authorization, content-type, apikey",
          "access-control-max-age": "600",
        },
      });
    }

    if (request.method !== "GET") return failure(405);
    if (!env.SUPABASE_PUBLISHABLE_KEY?.startsWith("sb_publishable_")) {
      return failure(503);
    }

    const token = request.headers.get("authorization")?.match(/^Bearer ([^ ]+)$/i)?.[1];
    const cache = caches.default;
    const key = new Request(url.origin + "/_xern-shared-v1" + route);
    const keyset = new Request(url.origin + "/_xern-shared-v1/jwks");

    if (!await validToken(token, () => readKeys(cache, keyset))) {
      console.warn("Xern: Worker session verification failed", {
        bearerPresent: Boolean(token),
      });
      return failure(401);
    }

    let step = "check shared cache";
    try {
      const hit = await cache.match(key);
      if (hit) return playerResponse(hit, "HIT");

      step = "fetch Supabase data";
      const upstream = await fetch(database + route, {
        headers: {
          apikey: env.SUPABASE_PUBLISHABLE_KEY,
          authorization: "Bearer " + token,
        },
        redirect: "manual",
        signal: AbortSignal.timeout(5000),
      });

      if (!upstream.ok) {
        console.warn("Xern: Supabase read failed", upstream.status);
        return failure(upstream.status >= 400 ? upstream.status : 502);
      }
      if (!upstream.headers.get("content-type")?.includes("application/json")) {
        console.warn("Xern: Supabase returned a non-JSON response");
        return failure(502);
      }

      step = "prepare cached response";
      const stored = new Response(upstream.body, {
        headers: {
          "content-type": "application/json; charset=utf-8",
          "cache-control": "public, max-age=" + ttl,
        },
      });

      ctx.waitUntil(cache.put(key, stored.clone()).catch(error => {
        console.warn("Xern: shared cache write failed", error.name);
      }));
      return playerResponse(stored, "MISS");
    } catch (error) {
      console.warn("Xern: shared read exception", {
        step,
        type: error.name,
        message: error.message,
      });
      return failure(502);
    }
  },
};
