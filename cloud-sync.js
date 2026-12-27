(function () {
  const WORKER_BASE = "https://toolsscm.pdca.workers.dev";
  const ENDPOINTS = {
    list: `${WORKER_BASE}/api/uploads`,
    upload: `${WORKER_BASE}/api/uploads`,
  };

  async function safeFetch(url, options = {}) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 12000);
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

  window.ScmCloudSync = {
    baseUrl: WORKER_BASE,
    muatUploadCloud,
    simpanUploadCloud,
  };

  window.addEventListener("DOMContentLoaded", () => {
    muatUploadCloud().catch(() => {});
  });
})();
