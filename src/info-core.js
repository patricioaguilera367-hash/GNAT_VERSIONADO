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

  // R22 / S6 — línea «Historial de cambios»: cuántas entradas hay en el almacén aparte.
  const describeHistory = (count) => ({
    label: "Historial de cambios",
    value: Number.isFinite(count) ? `${count} entrada(s)` : "no disponible"
  });

  // R26 / S6 — línea «Por revisar»: discrepancias con GNAT que esperan decisión (se resuelven en el botón «Por revisar»).
  const describeReview = (count) => ({
    label: "Por revisar (discrepancias con GNAT)",
    value: Number.isFinite(count) ? (count === 0 ? "0: nada pendiente" : `${count} pendiente(s) · botón «Por revisar» de la barra superior`) : "no disponible"
  });

  const groupPatchnotes = (list) => (Array.isArray(list) ? list : []).map((e) => ({
    version: String(e?.version ?? ""),
    fecha: String(e?.fecha ?? ""),
    commit: String(e?.commit ?? ""),
    notas: Array.isArray(e?.notas) ? e.notas.map(String) : []
  }));

  // R15 — formas de código: primer carácter literal; el resto, letras=L<n>, dígitos=D<n>, otro = literal.
  // Sirve para ver qué combinaciones existen de verdad (FBC1234 -> F+L2+D4) en vez de suponerlas.
  const codeShapes = (codes) => {
    const counts = new Map();
    for (const raw of Array.isArray(codes) ? codes : []) {
      const c = String(raw || "").toUpperCase();
      if (!c) continue;
      const rest = c.slice(1).match(/[A-Z]+|\d+|[^A-Z\d]/g) || [];
      const shape = [c[0], ...rest.map((t) => (/^[A-Z]/.test(t) ? "L" + t.length : /^\d/.test(t) ? "D" + t.length : t))].join("+");
      counts.set(shape, (counts.get(shape) || 0) + 1);
    }
    return [...counts.entries()]
      .map(([shape, count]) => ({ shape, count }))
      .sort((a, b) => b.count - a.count || (a.shape < b.shape ? -1 : 1));
  };

  // Prueba de recuperación: de los códigos conocidos, cuántos están en el conjunto guardado.
  const recoveryLine = (known, have) => {
    const list = [...new Set((Array.isArray(known) ? known : []).map((c) => String(c || "").toUpperCase()).filter(Boolean))];
    const missing = list.filter((c) => !have.has(c));
    return { found: list.length - missing.length, total: list.length, missing };
  };

  // R18 S5 — «Descripciones más frecuentes»: agrupa por el texto del ÚLTIMO paréntesis del display
  // («F123 (Poste de hormigón)» -> «Poste de hormigón»); top 15 por cantidad, empate por texto. Sin paréntesis: se ignora.
  const descriptionTypes = (displays, top = 15) => {
    const counts = new Map();
    for (const raw of displays || []) {
      const all = String(raw || "").match(/\(([^()]*)\)/g);
      if (!all) continue;
      const type = all[all.length - 1].slice(1, -1).trim();
      if (type) counts.set(type, (counts.get(type) || 0) + 1);
    }
    return [...counts.entries()]
      .map(([type, count]) => ({ type, count }))
      .sort((x, y) => y.count - x.count || (x.type < y.type ? -1 : x.type > y.type ? 1 : 0))
      .slice(0, top);
  };

  window.__C_INFO_CORE = { formatBytes, idbLocationHint, describeStorage, groupPatchnotes, codeShapes, recoveryLine, descriptionTypes, describeHistory, describeReview };
})();
