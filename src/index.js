const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type",
};

function jsonResponse(data, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json",
      ...CORS_HEADERS,
      ...extraHeaders,
    },
  });
}

function createUploadId() {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: CORS_HEADERS });
    }

    if (url.pathname === "/api/health") {
      return jsonResponse(
        { ok: true, hasDb: Boolean(env.DB_SCM) },
        200,
        { "Cache-Control": "no-store" }
      );
    }

    if (url.pathname === "/api/uploads") {
      if (!env.DB_SCM) {
        return jsonResponse({ ok: false, error: "DB_SCM binding missing" }, 500);
      }

      if (request.method === "GET") {
        const plant = url.searchParams.get("plant");
        const rawLimit = Number(url.searchParams.get("limit") || 20);
        const limit = Number.isFinite(rawLimit)
          ? Math.min(Math.max(Math.trunc(rawLimit), 1), 100)
          : 20;

        const stmt = plant
          ? env.DB_SCM.prepare(
              "SELECT id, plant, source_name, payload_json, uploaded_by, created_at FROM uploads WHERE plant = ? ORDER BY created_at DESC LIMIT ?"
            ).bind(plant, limit)
          : env.DB_SCM.prepare(
              "SELECT id, plant, source_name, payload_json, uploaded_by, created_at FROM uploads ORDER BY created_at DESC LIMIT ?"
            ).bind(limit);

        const { results } = await stmt.all();
        return jsonResponse({ ok: true, data: results || [] }, 200, {
          "Cache-Control": "no-store",
        });
      }

      if (request.method === "POST") {
        let body;
        try {
          body = await request.json();
        } catch {
          return jsonResponse({ ok: false, error: "Invalid JSON body" }, 400);
        }

        const payload = body?.payload ?? body?.payload_json;
        if (payload === undefined || payload === null) {
          return jsonResponse({ ok: false, error: "payload is required" }, 400);
        }

        const id = body?.id ? String(body.id) : createUploadId();
        const plant = body?.plant ? String(body.plant) : null;
        const sourceName = body?.source_name ? String(body.source_name) : null;
        const uploadedBy = body?.uploaded_by ? String(body.uploaded_by) : null;
        const payloadJson =
          typeof payload === "string" ? payload : JSON.stringify(payload);

        await env.DB_SCM.prepare(
          `INSERT INTO uploads (id, plant, source_name, payload_json, uploaded_by)
           VALUES (?, ?, ?, ?, ?)`
        )
          .bind(id, plant, sourceName, payloadJson, uploadedBy)
          .run();

        return jsonResponse(
          { ok: true, id, plant, source_name: sourceName },
          201,
          { "Cache-Control": "no-store" }
        );
      }

      return jsonResponse({ ok: false, error: "Method not allowed" }, 405);
    }

    if (env.ASSETS) {
      return env.ASSETS.fetch(request);
    }

    return new Response("Not found", { status: 404, headers: CORS_HEADERS });
  },
};
