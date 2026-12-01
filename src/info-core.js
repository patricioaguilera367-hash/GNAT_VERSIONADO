(() => {
  // R13 — Núcleo puro de la pantalla «Info»: sin DOM ni red, evaluable en Node (arnés).
  // Expone window.__C_INFO_CORE; app.js sólo pinta lo que estas funciones devuelven.

  const formatBytes = (n) => {
    const v = Number(n);
    if (!Number.isFinite(v) || v < 0) return "—";
    if (v < 1024) return `${Math.round(v)} B`;
    const units = ["KB", "MB", "GB", "TB"];
    let x = v / 1024;
    let i = 0;
    while (x >= 1024 && i < units.length - 1) { x /= 1024; i++; }
    return `${x.toFixed(1)} ${units[i]}`;
  };

  // Chromium nombra la carpeta del origen como <esquema>_<host>_<puerto>.indexeddb.leveldb
  // (puerto por defecto -> 0). Es una plantilla: la página no puede comprobar la ruta real.
  const originFolder = (origin) => {
    try {
      const u = new URL(origin);
      const scheme = u.protocol.replace(":", "");
      const port = u.port || "0";
      return `${scheme}_${u.hostname}_${port}.indexeddb.leveldb`;
    } catch (_) {
      return "<origen>.indexeddb.leveldb";
    }
  };

  const idbLocationHint = (origin, browserName) => {
    const nav = browserName === "Brave" ? "BraveSoftware\\Brave-Browser"
      : browserName === "Edge" ? "Microsoft\\Edge"
        : "Google\\Chrome";
    return `%LOCALAPPDATA%\\${nav}\\User Data\\<Perfil>\\IndexedDB\\${originFolder(origin)} (${browserName || "Chrome"})`;
  };

  // Devuelve líneas {label, value} listas para pintar.
  const describeStorage = ({ dbName, dbVersion, stores, usage, quota, origin } = {}) => {
    const lines = [
      { label: "Base IndexedDB", value: `${dbName || "—"} (versión ${dbVersion ?? "—"})` }
    ];
    for (const [name, count] of Object.entries(stores || {})) {
      lines.push({ label: `Almacén ${name}`, value: `${count} registro(s)` });
    }
    lines.push({
      label: "Uso / cuota",
      value: Number.isFinite(usage) && Number.isFinite(quota) ? `${formatBytes(usage)} de ${formatBytes(quota)}` : "no disponible"
    });
    lines.push({ label: "Origen", value: origin || "—" });
    return lines;
  };

  const groupPatchnotes = (list) => (Array.isArray(list) ? list : []).map((e) => ({
    version: String(e?.version ?? ""),
    fecha: String(e?.fecha ?? ""),
    commit: String(e?.commit ?? ""),
    notas: Array.isArray(e?.notas) ? e.notas.map(String) : []
  }));

  window.__C_INFO_CORE = { formatBytes, idbLocationHint, describeStorage, groupPatchnotes };
})();
