(function () {
  const WORKER_BASE = "https://toolsscm.pdca.workers.dev";
  const ENDPOINTS = {
    list: `${WORKER_BASE}/api/uploads`,
    upload: `${WORKER_BASE}/api/uploads`,
  };

  async function safeFetch(url, options = {}) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 20000);
    try {
      const res = await fetch(url, {
        ...options,
        signal: controller.signal,
        headers: {
          "Content-Type": "application/json",
          ...(options.headers || {}),
        },
      });
      const text = await res.text();
      let data = null;
      try {
        data = text ? JSON.parse(text) : null;
      } catch (_) {
        data = { raw: text };
      }
      return { ok: res.ok, status: res.status, data };
    } catch (err) {
      return { ok: false, status: 0, error: String(err && err.message ? err.message : err) };
    } finally {
      clearTimeout(timer);
    }
  }

  async function muatUploadCloud() {
    const res = await safeFetch(ENDPOINTS.list, { method: "GET" });
    if (!res.ok || !res.data) return [];
    const rows = Array.isArray(res.data.data)
      ? res.data.data
      : Array.isArray(res.data)
      ? res.data
      : [];
    window.__SCM_CLOUD_UPLOADS__ = rows;
    return rows;
  }

  async function simpanUploadCloud(payload) {
    const body = {
      plant: payload?.plant || "Jombang",
      source_name: payload?.source_name || payload?.fileName || "upload-harian",
      uploaded_by: payload?.uploaded_by || "admin",
      payload_json: JSON.stringify(payload || {}),
    };
    return await safeFetch(ENDPOINTS.upload, {
      method: "POST",
      body: JSON.stringify(body),
    });
  }

  async function catatHapusCloud(dateStr) {
    if (!dateStr) return { ok: false };
    // Best-effort DELETE if Worker supports it; safely ignored if 404/405
    return await safeFetch(`${ENDPOINTS.upload}?date=${encodeURIComponent(dateStr)}`, {
      method: "DELETE",
    });
  }

  async function terapkanSnapshotCloudKeLokalDetail(putSnapshotFn, deletedSet) {
    const rows = await muatUploadCloud();
    if (!Array.isArray(rows) || !rows.length || typeof putSnapshotFn !== "function") {
      return { applied: 0, skippedInvalid: 0, totalRows: Array.isArray(rows) ? rows.length : 0 };
    }

    const deleted = deletedSet instanceof Set ? deletedSet : new Set();

    // Urutkan dari terlama ke terbaru agar snapshot terbaru menang saat di-put
    const ordered = [...rows].sort((a, b) =>
      String(a?.created_at || "").localeCompare(String(b?.created_at || ""))
    );

    let applied = 0;
    let skippedInvalid = 0;
    for (const row of ordered) {
      let parsed = null;
      try {
        parsed = typeof row?.payload_json === "string"
          ? JSON.parse(row.payload_json)
          : row?.payload_json;
      } catch (_) {
        parsed = null;
      }

      const snap = parsed && parsed.snapshot ? parsed.snapshot : null;
      if (!snap || !snap.date || !snap.data) {
        skippedInvalid += 1;
        continue;
      }
      if (deleted.has(String(snap.id || snap.date))) continue;

      await putSnapshotFn(snap);
      applied += 1;
    }
    return { applied, skippedInvalid, totalRows: rows.length };
  }

  async function terapkanSnapshotCloudKeLokal(putSnapshotFn, deletedSet) {
    const detail = await terapkanSnapshotCloudKeLokalDetail(putSnapshotFn, deletedSet);
    return detail.applied;
  }

  window.ScmCloudSync = {
    baseUrl: WORKER_BASE,
    muatUploadCloud,
    simpanUploadCloud,
    catatHapusCloud,
    terapkanSnapshotCloudKeLokal,
    terapkanSnapshotCloudKeLokalDetail,
  };

  window.addEventListener("DOMContentLoaded", () => {
    muatUploadCloud().catch(() => {});
  });
})();
