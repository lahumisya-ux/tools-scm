const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, DELETE, OPTIONS",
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

function extractDateKey(value) {
  if (!value) return "";
  const match = String(value).trim().match(/\d{4}-\d{2}-\d{2}/);
  return match ? match[0] : "";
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

    if (url.pathname === "/api/uploads" || url.pathname.startsWith("/api/uploads/")) {
      if (!env.DB_SCM) {
        return jsonResponse({ ok: false, error: "DB_SCM binding missing" }, 500);
      }

      if (request.method === "GET" && url.pathname === "/api/uploads") {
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

      if (request.method === "POST" && url.pathname === "/api/uploads") {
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

      if (request.method === "DELETE") {
        const pathPart = url.pathname.startsWith("/api/uploads/")
          ? decodeURIComponent(url.pathname.slice("/api/uploads/".length)).trim()
          : "";

        let body = null;
        try {
          const raw = await request.text();
          if (raw) body = JSON.parse(raw);
        } catch {
          body = null;
        }

        const queryDate = url.searchParams.get("date");
        const bodyDate = body?.date || body?.snapshot_id || "";
        const targetDate =
          extractDateKey(queryDate) ||
          extractDateKey(pathPart) ||
          extractDateKey(bodyDate);

        const targetId = String(
          url.searchParams.get("id") ||
            body?.id ||
            (!targetDate ? pathPart : "") ||
            ""
        ).trim();

        if (!targetDate && !targetId) {
          return jsonResponse(
            { ok: false, error: "date (YYYY-MM-DD) or id is required" },
            400,
            { "Cache-Control": "no-store" }
          );
        }

        let result;
        if (targetDate && targetId) {
          result = await env.DB_SCM.prepare(
            `DELETE FROM uploads
             WHERE id = ?1
                OR json_extract(payload_json, '$.date') = ?2
                OR json_extract(payload_json, '$.snapshot_id') = ?2
                OR json_extract(payload_json, '$.snapshot.date') = ?2
                OR json_extract(payload_json, '$.snapshot.id') = ?2`
          )
            .bind(targetId, targetDate)
            .run();
        } else if (targetDate) {
          result = await env.DB_SCM.prepare(
            `DELETE FROM uploads
             WHERE id = ?1
                OR json_extract(payload_json, '$.date') = ?1
                OR json_extract(payload_json, '$.snapshot_id') = ?1
                OR json_extract(payload_json, '$.snapshot.date') = ?1
                OR json_extract(payload_json, '$.snapshot.id') = ?1`
          )
            .bind(targetDate)
            .run();
        } else {
          result = await env.DB_SCM.prepare("DELETE FROM uploads WHERE id = ?1")
            .bind(targetId)
            .run();
        }

        return jsonResponse(
          {
            ok: true,
            deleted_date: targetDate || null,
            deleted_id: targetId || null,
            changes: result?.meta?.changes ?? 0,
          },
          200,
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
