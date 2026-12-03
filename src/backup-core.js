(() => {
  "use strict";

  // R19 — Núcleo puro del respaldo absoluto: sin DOM ni IndexedDB ni crypto, evaluable en Node.
  // Expone window.__C_BACKUP_CORE. Todo lo externo (hash, escritura/lectura de archivos) se inyecta:
  // app.js aporta crypto.subtle y los handles de carpeta; el arnés aporta node:crypto y un Map.
  // Qué almacenes existen NO se sabe acá: los enumera app.js desde db.objectStoreNames.
  const FORMATO = "gnat-respaldo";
  const FORMATO_VERSION = 1;
  const MAX_FILE_BYTES = 64 * 1024 * 1024;
  const MAX_OMITIDOS = 1000;
  const MAX_DEPTH = 200;
  const SAFE_NAME = /^[A-Za-z0-9_][A-Za-z0-9_.-]*$/;
  const HEX64 = /^[0-9a-f]{64}$/;

  const encoder = new TextEncoder();
  const tag = (v) => Object.prototype.toString.call(v);

  const utf8Length = (s) => {
    let n = 0;
    for (let i = 0; i < s.length; i++) {
      const c = s.charCodeAt(i);
      if (c < 0x80) n += 1;
      else if (c < 0x800) n += 2;
      else if (c >= 0xd800 && c <= 0xdbff && i + 1 < s.length && (s.charCodeAt(i + 1) & 0xfc00) === 0xdc00) { n += 4; i++; }
      else n += 3;
    }
    return n;
  };

  // ¿Es JSON sin pérdida? Rechaza lo que JSON volvería otra cosa o nada: handles, fechas, mapas,
  // funciones, NaN/Infinity, ciclos (por profundidad).
  const isPlain = (v, depth = 0) => {
    if (depth > MAX_DEPTH) return false;
    if (v === null) return true;
    const t = typeof v;
    if (t === "string" || t === "boolean") return true;
    if (t === "number") return Number.isFinite(v);
    if (t !== "object") return false;
    if (Array.isArray(v)) return v.every((x) => isPlain(x, depth + 1));
    if (tag(v) !== "[object Object]") return false;
    return Object.keys(v).every((k) => v[k] === undefined || isPlain(v[k], depth + 1));
  };

  // Una línea por registro. Con llave en línea (keyPath) la línea es el registro; sin ella, {k, v}.
  const serializeRecord = (value, key, inline) => {
    try {
      if (!isPlain(value)) return { ok: false, motivo: "valor no serializable como JSON (handle, fecha, ciclo, NaN…)" };
      if (inline) return { ok: true, line: JSON.stringify(value) };
      if (!isPlain(key)) return { ok: false, motivo: "llave no serializable como JSON" };
      return { ok: true, line: JSON.stringify({ k: key, v: value }) };
    } catch (e) {
      return { ok: false, motivo: `no se pudo serializar: ${e && e.message}` };
    }
  };

  const parseNdjson = (text, inline) => {
    const records = [];
    const errors = [];
    const lines = String(text).split("\n");
    if (lines.length && lines[lines.length - 1] === "") lines.pop();
    lines.forEach((raw, i) => {
      try {
        const obj = JSON.parse(raw);
        if (inline) records.push({ value: obj, key: undefined });
        else {
          if (!obj || typeof obj !== "object" || !("k" in obj) || !("v" in obj)) throw new Error("falta k/v");
          records.push({ value: obj.v, key: obj.k });
        }
      } catch (e) {
        errors.push({ linea: i + 1, error: e && e.message });
      }
    });
    return { records, errors, lineas: lines.length };
  };

  const safeName = (store) => String(store).replace(/[^A-Za-z0-9_.-]/g, "_").replace(/^[.-]+/, "_");

  // Parte un flujo de líneas en archivos de ≤ maxBytes. Un archivo se entrega completo a writeFile
  // (como mucho maxBytes en memoria) y se hashea al cerrarlo. Una línea que no cabe abre otro archivo;
  // una sola línea mayor que el límite queda sola en el suyo.
  const createSplitter = ({ store, maxBytes = MAX_FILE_BYTES, sha256, writeFile }) => {
    const archivos = [];
    let chunks = [];
    let bytes = 0;
    let lineas = 0;
    const flush = async () => {
      if (!lineas) return;
      const nombre = `${safeName(store)}-${String(archivos.length + 1).padStart(4, "0")}.ndjson`;
      const data = encoder.encode(chunks.join(""));
      chunks = [];
      const entry = { nombre, bytes: data.length, sha256: await sha256(data), lineas };
      bytes = 0;
      lineas = 0;
      await writeFile(nombre, data);
      archivos.push(entry);
    };
    return {
      async push(line) {
        const lb = utf8Length(line) + 1;
        if (lineas && bytes + lb > maxBytes) await flush();
        chunks.push(line, "\n");
        bytes += lb;
        lineas++;
      },
      async finish() { await flush(); return { archivos }; }
    };
  };

  const hex = (n) => String(n).padStart(2, "0");
  const backupFolderName = (d) =>
    `gnat-respaldo-${d.getFullYear()}${hex(d.getMonth() + 1)}${hex(d.getDate())}-${hex(d.getHours())}${hex(d.getMinutes())}`;

  const bodyOf = (m) => ({
    formato: FORMATO, formatoVersion: FORMATO_VERSION, appVersion: m.appVersion, dbName: m.dbName,
    dbVersion: m.dbVersion, fecha: m.fecha, almacenes: m.almacenes
  });
  const seal = async (body, sha256) => sha256(encoder.encode(JSON.stringify(body)));

  // El sello cubre todo el manifest salvo sí mismo: detecta ediciones o cortes, no es una firma.
  const buildManifest = async (spec, sha256) => {
    const body = bodyOf(spec);
    return { ...body, integridad: await seal(body, sha256) };
  };

  const verifyManifest = async (m, { sha256, appDbVersion, appStores }) => {
    const errors = [];
    if (!m || typeof m !== "object" || Array.isArray(m)) return { ok: false, errors: ["manifest ilegible"] };
    if (m.formato !== FORMATO || m.formatoVersion !== FORMATO_VERSION) errors.push(`formato desconocido: ${m.formato} v${m.formatoVersion}`);
    if (typeof m.dbName !== "string" || !m.dbName) errors.push("falta dbName");
    if (!Number.isInteger(m.dbVersion) || m.dbVersion < 1) errors.push("dbVersion inválido");
    else if (m.dbVersion > appDbVersion) errors.push(`dbVersion del respaldo (${m.dbVersion}) mayor que el de la app (${appDbVersion}): actualizá la extensión antes de restaurar`);
    if (!m.almacenes || typeof m.almacenes !== "object" || Array.isArray(m.almacenes)) { errors.push("faltan almacenes"); return { ok: false, errors }; }
    if (typeof m.integridad !== "string" || !HEX64.test(m.integridad)) errors.push("falta el sello de integridad");
    else {
      const { integridad, ...rest } = m;
      if ((await seal(rest, sha256)) !== integridad) errors.push("el manifest fue alterado (sello de integridad distinto)");
    }
    const seen = new Set();
    for (const [store, s] of Object.entries(m.almacenes)) {
      if (Array.isArray(appStores) && !appStores.includes(store)) errors.push(`${store}: la app no tiene ese almacén`);
      if (!s || !Array.isArray(s.archivos) || !Number.isInteger(s.cantidad) || s.cantidad < 0 || !Array.isArray(s.omitidos)) { errors.push(`${store}: entrada inválida`); continue; }
      let lineas = 0;
      for (const f of s.archivos) {
        if (!f || typeof f.nombre !== "string" || !SAFE_NAME.test(f.nombre) || f.nombre === "manifest.json") errors.push(`${store}: nombre de archivo inválido (${f && f.nombre})`);
        else if (seen.has(f.nombre)) errors.push(`${store}: archivo repetido ${f.nombre}`);
        else seen.add(f.nombre);
        if (!f || !Number.isInteger(f.bytes) || f.bytes < 0 || !Number.isInteger(f.lineas) || f.lineas < 0 || typeof f.sha256 !== "string" || !HEX64.test(f.sha256)) { errors.push(`${store}: datos de archivo inválidos (${f && f.nombre})`); continue; }
        lineas += f.lineas;
      }
      if (lineas !== s.cantidad) errors.push(`${store}: cantidad ${s.cantidad} no coincide con la suma de líneas ${lineas}`);
    }
    return { ok: errors.length === 0, errors };
  };

  // Verifica TODO antes de escribir nada: bytes, sha256, líneas y que cada línea sea JSON válido.
  const verifyFiles = async (m, { readFile, sha256, onFile }) => {
    const errors = [];
    let registros = 0;
    for (const [store, s] of Object.entries(m.almacenes)) {
      for (const f of s.archivos) {
        if (onFile) onFile(f.nombre);
        let data;
        try { data = await readFile(f.nombre); } catch (e) { errors.push(`${f.nombre}: no se pudo leer (${e && e.message})`); continue; }
        if (data.length !== f.bytes) { errors.push(`${f.nombre}: ${data.length} bytes, el manifest dice ${f.bytes}`); continue; }
        if ((await sha256(data)) !== f.sha256) { errors.push(`${f.nombre}: sha256 distinto`); continue; }
        let text;
        try { text = new TextDecoder("utf-8", { fatal: true }).decode(data); } catch { errors.push(`${f.nombre}: no es UTF-8 válido`); continue; }
        const p = parseNdjson(text, s.llaveEnLinea !== false);
        if (p.errors.length) { errors.push(`${f.nombre}: línea ${p.errors[0].linea} corrupta (${p.errors[0].error})${p.errors.length > 1 ? ` y ${p.errors.length - 1} más` : ""}`); continue; }
        if (p.lineas !== f.lineas) { errors.push(`${f.nombre}: ${p.lineas} líneas, el manifest dice ${f.lineas}`); continue; }
        registros += p.lineas;
      }
    }
    return { ok: errors.length === 0, errors, registros };
  };

  const thousands = (n) => String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ".");
  const describeLastBackup = (rec) => {
    if (!rec || !rec.fecha) return "ninguno todavía";
    // El formato de fecha (DD-MM-AAAA HH:MM, hora local) tiene un solo dueño: history-core.
    const when = window.__C_HISTORY.formatDate(rec.fecha) || "fecha desconocida";
    return `${when} · ${thousands(Number(rec.registros) || 0)} registros${rec.carpeta ? ` · ${rec.carpeta}` : ""}`;
  };

  window.__C_BACKUP_CORE = {
    MAX_FILE_BYTES, MAX_OMITIDOS, utf8Length, serializeRecord, parseNdjson, createSplitter,
    backupFolderName, buildManifest, verifyManifest, verifyFiles, describeLastBackup
  };
})();
