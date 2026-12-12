// Cloudflare Pages Function: GET /api/player?id=123456789
// Путь файла: functions/api/player.js -> автоматически мапится на маршрут /api/player

const CACHE_TTL_MS = 15 * 60 * 1000; // 15 минут кэша
const cache = new Map();

function corsHeaders() {
  return {
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Methods": "GET, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type",
    "Content-Type": "application/json; charset=utf-8",
  };
}

function getCached(id) {
  const entry = cache.get(id);
  if (!entry) return null;
  if (Date.now() > entry.expiresAt) {
    cache.delete(id);
    return null;
  }
  return entry.payload;
}

function setCached(id, payload) {
  cache.set(id, {
    payload,
    expiresAt: Date.now() + CACHE_TTL_MS,
  });
}

async function queryUpstreamNickname(playerId, env) {
  const upstreamUrl = ((env && env.UPSTREAM_SO2_API_URL) || "").trim();
  if (!upstreamUrl) {
    return null;
  }

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 5000);

  try {
    const sep = upstreamUrl.includes("?") ? "&" : "?";
    const headers = { Accept: "application/json" };
    if (env && env.UPSTREAM_SO2_API_KEY) {
      headers.Authorization = `Bearer ${env.UPSTREAM_SO2_API_KEY}`;
    }

    const resp = await fetch(`${upstreamUrl}${sep}id=${encodeURIComponent(playerId)}`, {
      method: "GET",
      signal: controller.signal,
      headers,
    });

    if (!resp.ok) {
      return null;
    }

    const data = await resp.json();
    const nick =
      (data && (data.nickname || data.nick || data.username || data.name)) ||
      (data && data.data && (data.data.nickname || data.data.nick));

    return nick ? String(nick).trim() : null;
  } catch (err) {
    return null;
  } finally {
    clearTimeout(timeoutId);
  }
}

export async function onRequestOptions() {
  return new Response(null, {
    status: 204,
    headers: corsHeaders(),
  });
}

export async function onRequestGet(context) {
  const { request, env } = context;
  const url = new URL(request.url);
  const rawId = url.searchParams.get("id") || "";
  const playerId = String(rawId).replace(/[^0-9]/g, "").trim();

  if (playerId.length < 4 || playerId.length > 12) {
    return new Response(
      JSON.stringify({
        found: false,
        error: "Invalid player ID (expected 4..12 digits)",
      }),
      {
        status: 400,
        headers: corsHeaders(),
      }
    );
  }

  const cached = getCached(playerId);
  if (cached) {
    return new Response(JSON.stringify({ ...cached, cached: true }), {
      status: 200,
      headers: corsHeaders(),
    });
  }

  const liveNick = await queryUpstreamNickname(playerId, env);
  const payload = liveNick
    ? {
        id: playerId,
        nickname: liveNick,
        found: true,
        source: "upstream",
      }
    : {
        id: playerId,
        nickname: `Игрок #${playerId}`,
        found: false,
        source: "fallback",
      };

  setCached(playerId, payload);
  return new Response(JSON.stringify({ ...payload, cached: false }), {
    status: 200,
    headers: corsHeaders(),
  });
}