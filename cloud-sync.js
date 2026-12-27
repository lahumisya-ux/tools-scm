(function () {
  const WORKER_BASE = "https://toolsscm.pdca.workers.dev";
  const ENDPOINTS = {
    list: `${WORKER_BASE}/api/uploads`,
    upload: `${WORKER_BASE}/api/uploads`,
  };
  const TOMBSTONE_KEY = "OBOV_SCM_CLOUD_TOMBSTONES_V1";

  function normalizeDateKey(val) {
    if (!val) return "";
    const str = String(val).trim();
    const match = str.match(/\d{4}-\d{2}-\d{2}/);
    return match ? match[0] : str;
  }

  function loadTombstones() {
    try {
      const raw = localStorage.getItem(TOMBSTONE_KEY);
      const parsed = JSON.parse(raw || "{}");
      return parsed && typeof parsed === "object" ? parsed : {};
    } catch (_) {
      return {};
    }
  }

  function saveTombstones(mapObj) {
    try {
      localStorage.setItem(TOMBSTONE_KEY, JSON.stringify(mapObj || {}));
    } catch (_) {}
  }

  function recordTombstone(dateKey) {
    const key = normalizeDateKey(dateKey);
    if (!key) return;
    const mapObj = loadTombstones();
    mapObj[key] = Date.now();
    saveTombstones(mapObj);
  }

  function clearTombstone(dateKey) {
    const key = normalizeDateKey(dateKey);
    if (!key) return;
    const mapObj = loadTombstones();
    if (Object.prototype.hasOwnProperty.call(mapObj, key)) {
      delete mapObj[key];
      saveTombstones(mapObj);
    }
  }

  function parsePayloadJson(row) {
    let raw = row && Object.prototype.hasOwnProperty.call(row, "payload_json")
      ? row.payload_json
      : row;

    for (let i = 0; i < 2; i += 1) {
      if (typeof raw !== "string") break;
      try {
        raw = JSON.parse(raw);
      } catch (_) {
        return null;
      }
    }
    return raw && typeof raw === "object" ? raw : null;
  }

  function extractSnapshot(row) {
    const parsed = parsePayloadJson(row);
    if (!parsed || typeof parsed !== "object") return null;

    const candidate =
      parsed.snapshot && typeof parsed.snapshot === "object"
        ? parsed.snapshot
        : parsed.data && parsed.data.snapshot && typeof parsed.data.snapshot === "object"
        ? parsed.data.snapshot
        : parsed.data && typeof parsed.data === "object" && (parsed.data.TSHIRTBAG || parsed.data.AGRI)
        ? parsed
        : null;

    if (!candidate) return null;

    const dateKey = normalizeDateKey(
      candidate.date ||
        candidate.id ||
        parsed.date ||
        parsed.snapshot_id ||
        row?.date ||
        ""
    );
    const dataObj = candidate.data || candidate;

    if (!dateKey || !dataObj || typeof dataObj !== "object") return null;

    return {
      ...candidate,
      id: String(candidate.id || dateKey),
      date: dateKey,
      data: dataObj,
    };
  }

  function getRowTimestamp(row, snap) {
    const candidates = [
      row?.updated_at,
      row?.created_at,
      snap?.updatedAt,
      snap?.createdAt,
      row?.id,
    ];
    for (const c of candidates) {
      if (!c) continue;
      const ms = Date.parse(String(c));
      if (!Number.isNaN(ms)) return ms;
    }
    return 0;
  }

  async function safeFetch(url, options = {}) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 20000);
    try {
      const res = await fetch(url, {
        ...options,
        cache: "no-store",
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
      return {
        ok: false,
        status: 0,
        error: String(err && err.message ? err.message : err),
      };
    } finally {
      clearTimeout(timer);
    }
  }

  async function muatUploadCloud(options = {}) {
    const bust = options.bustCache === false ? "" : `?_t=${Date.now()}`;
    const res = await safeFetch(`${ENDPOINTS.list}${bust}`, { method: "GET" });
    if (!res.ok || !res.data) {
      window.__SCM_CLOUD_LAST_ERROR__ = res.error || `HTTP ${res.status}`;
      window.__SCM_CLOUD_FETCH_OK__ = false;
      return [];
    }
    const rows = Array.isArray(res.data.data)
      ? res.data.data
      : Array.isArray(res.data)
      ? res.data
      : [];
    window.__SCM_CLOUD_UPLOADS__ = rows;
    window.__SCM_CLOUD_LAST_ERROR__ = null;
    window.__SCM_CLOUD_FETCH_OK__ = true;
    return rows;
  }

  async function simpanUploadCloud(payload) {
    const normalizedDate = normalizeDateKey(
      payload?.date || payload?.snapshot?.date || payload?.snapshot_id || ""
    );
    if (normalizedDate) clearTombstone(normalizedDate);

    const cleanPayload = {
      ...(payload || {}),
      date: normalizedDate || payload?.date || "",
      snapshot_id: payload?.snapshot_id || normalizedDate || "",
      snapshot: payload?.snapshot
        ? {
            ...payload.snapshot,
            id: String(payload.snapshot.id || normalizedDate || ""),
            date: normalizedDate || payload.snapshot.date || "",
          }
        : undefined,
    };

    const body = {
      plant: cleanPayload.plant || "Jombang",
      source_name: cleanPayload.source_name || cleanPayload.fileName || "upload-harian",
      uploaded_by: cleanPayload.uploaded_by || "admin",
      date: cleanPayload.date || undefined,
      snapshot_id: cleanPayload.snapshot_id || undefined,
      payload_json: JSON.stringify(cleanPayload),
    };

    return await safeFetch(ENDPOINTS.upload, {
      method: "POST",
      body: JSON.stringify(body),
    });
  }

  async function catatHapusCloud(dateStr) {
    const key = normalizeDateKey(dateStr);
    if (!key) return { ok: false, status: 0 };
    recordTombstone(key);

    let res = await safeFetch(`${ENDPOINTS.upload}?date=${encodeURIComponent(key)}`, {
      method: "DELETE",
    });
    if (res.ok) return res;

    const resPath = await safeFetch(`${ENDPOINTS.upload}/${encodeURIComponent(key)}`, {
      method: "DELETE",
    });
    if (resPath.ok) return resPath;

    const resBody = await safeFetch(ENDPOINTS.upload, {
      method: "DELETE",
      body: JSON.stringify({ date: key, snapshot_id: key }),
    });
    if (resBody.ok) return resBody;

    return {
      ok: false,
      status: res.status || resPath.status || resBody.status || 0,
      workerUnsupported: true,
      error: "Worker DELETE tidak aktif / gagal menghapus di D1",
    };
  }

  async function terapkanSnapshotCloudKeLokalDetail(putSnapshotFn, deletedSet, options = {}) {
    const rows = await muatUploadCloud({ bustCache: true });
    const fetchOk = Boolean(window.__SCM_CLOUD_FETCH_OK__);
    if (!Array.isArray(rows) || !rows.length || typeof putSnapshotFn !== "function") {
      const report = {
        applied: 0,
        skippedInvalid: 0,
        blockedByDeleted: 0,
        deduped: 0,
        totalRows: Array.isArray(rows) ? rows.length : 0,
        appliedDates: [],
        cloudDates: [],
        fetchOk,
      };
      window.__SCM_LAST_SYNC_REPORT__ = report;
      return report;
    }

    const ignoreDeleted = Boolean(options && (options.ignoreDeleted || options.force));
    const deleted = deletedSet instanceof Set ? deletedSet : new Set();

    const latestByKey = new Map();
    let skippedInvalid = 0;
    let deduped = 0;

    for (const row of rows) {
      const snap = extractSnapshot(row);
      if (!snap) {
        skippedInvalid += 1;
        continue;
      }
      const key = normalizeDateKey(snap.date || snap.id);
      const ts = getRowTimestamp(row, snap);
      const prev = latestByKey.get(key);

      if (!prev) {
        latestByKey.set(key, { key, snap, ts, row });
      } else {
        deduped += 1;
        if (ts >= prev.ts) {
          latestByKey.set(key, { key, snap, ts, row });
        }
      }
    }

    const ordered = Array.from(latestByKey.values()).sort((a, b) =>
      a.key.localeCompare(b.key)
    );
    const cloudDates = ordered.map(item => item.key);

    let applied = 0;
    let blockedByDeleted = 0;
    const appliedDates = [];

    for (const item of ordered) {
      const idKey = String(item.snap.id || item.key);
      const isBlocked =
        !ignoreDeleted && (deleted.has(item.key) || deleted.has(idKey));

      if (isBlocked) {
        blockedByDeleted += 1;
        continue;
      }

      await putSnapshotFn(item.snap);
      clearTombstone(item.key);
      applied += 1;
      appliedDates.push(item.key);
    }

    const report = {
      applied,
      skippedInvalid,
      blockedByDeleted,
      deduped,
      totalRows: rows.length,
      appliedDates,
      cloudDates,
      fetchOk,
    };
    window.__SCM_LAST_SYNC_REPORT__ = report;
    return report;
  }

  async function terapkanSnapshotCloudKeLokal(putSnapshotFn, deletedSet, options = {}) {
    const detail = await terapkanSnapshotCloudKeLokalDetail(
      putSnapshotFn,
      deletedSet,
      options
    );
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
    muatUploadCloud({ bustCache: true }).catch(() => {});
  });
})();
