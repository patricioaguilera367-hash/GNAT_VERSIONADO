(() => {
  "use strict";

  // R26 / S5-S6 — Núcleo puro del historial visible y de la lista «Por revisar». Sin DOM ni IndexedDB:
  // la app lee el almacén y aplica las acciones; acá sólo se decide qué marca lleva una celda, qué filas
  // tiene la lista de discrepancias, cuáles entran en el lote por umbral y qué entradas pasan un filtro.
  // La fecha se da formato con history-core (un solo dueño). Expone window.__C_REVIEW.
  const ORIGIN_LABEL = { user: "Usuario", gnat: "GNAT", import: "Importado", app: "App" };
  const MARK = {
    user: { letter: "U", text: "Editado por usuario" },
    gnat: { letter: "G", text: "Viene de GNAT" },
    import: { letter: "I", text: "Importado" },
    app: { letter: "A", text: "Asignado por la app" }
  };
  const FIELD_LABELS = {
    numero: "N°", rolPT: "Rol PT", codigo: "Código", codigoTerreno: "Código de terreno", colorPersonalizado: "Color",
    bloqueId: "Zona", bloques: "Zonas", supervisorId: "Supervisor", estadoEjec: "Estado", tipo: "Tipo",
    sseeCode: "S/E", proteccionTipo: "Protección", tipoEquipo: "Tipo de equipo", eptTipo: "EPT",
    accionPT: "Acción PT", observaciones: "Observaciones", geometry: "Coordenada"
  };
  const fieldLabel = (field) => FIELD_LABELS[field] || String(field ?? "");
  const originLabel = (origin) => ORIGIN_LABEL[origin] || String(origin ?? "");

  // Marca discreta de una celda: { letter, origin, title } o null si no hay procedencia conocida.
  const provenanceMark = (meta) => {
    const m = meta && MARK[meta.origin];
    if (!m) return null;
    const date = window.__C_HISTORY.formatDate(meta.at);
    return { letter: m.letter, origin: meta.origin, title: date ? m.text + " · " + date : m.text };
  };

  // 14 m · 2,5 m (decimal chileno; sobre 10 m los decimales sobran).
  const formatDistance = (m) => {
    const n = Number(m);
    if (!Number.isFinite(n)) return "";
    return (n >= 10 ? String(Math.round(n)) : n.toFixed(1).replace(".", ",")) + " m";
  };

  // points: [{ idx, id, code, discrepancy, fieldDiscrepancies }] (lo que el punto guarda en gnatMeta). Una fila por
  // discrepancia: las de coordenada primero (la más lejana arriba), luego las de campo en el orden de los puntos.
  const discrepancyRows = (points) => {
    const coord = [];
    const field = [];
    for (const p of Array.isArray(points) ? points : []) {
      if (!p) continue;
      const d = p.discrepancy;
      if (d && d.kind === "coordenada" && Number.isFinite(Number(d.distance)) && Number(d.distance) > 0) {
        const distance = Number(d.distance);
        coord.push({
          rowKey: "c:" + p.id, kind: "coordenada", idx: p.idx, pointId: p.id, code: p.code, distance,
          gnatLonLat: d.gnatLonLat || null, text: "Coordenada: a " + formatDistance(distance) + " de GNAT"
        });
      }
      for (const fd of Array.isArray(p.fieldDiscrepancies) ? p.fieldDiscrepancies : []) {
        if (!fd || !fd.field) continue;
        field.push({
          rowKey: "f:" + p.id + ":" + fd.field, kind: "campo", idx: p.idx, pointId: p.id, code: p.code, field: fd.field,
          current: fd.current ?? "", gnat: fd.gnat ?? "",
          text: fieldLabel(fd.field) + ": mío «" + (fd.current ?? "") + "» · GNAT «" + (fd.gnat ?? "") + "»"
        });
      }
    }
    coord.sort((a, b) => b.distance - a.distance);
    return [...coord, ...field];
  };

  // «X» del lote: número > 0 con coma o punto decimal; cualquier otra cosa es null (no se aplica nada).
  const parseThreshold = (raw) => {
    const s = String(raw ?? "").trim().replace(",", ".");
    if (!/^\d+(\.\d+)?$/.test(s)) return null;
    const n = Number(s);
    return n > 0 ? n : null;
  };

  // «Aceptar GNAT si difiere menos de X m»: sólo coordenadas, estrictamente menores que X.
  const batchByThreshold = (rows, x) => {
    const t = Number(x);
    if (!Number.isFinite(t) || t <= 0) return [];
    return (Array.isArray(rows) ? rows : []).filter((r) => r.kind === "coordenada" && r.distance < t);
  };

  // «DD-MM-AAAA» -> medianoche local en ms, o null si no existe esa fecha.
  const parseDMY = (s) => {
    const m = /^(\d{2})-(\d{2})-(\d{4})$/.exec(String(s ?? "").trim());
    if (!m) return null;
    const [d, mo, y] = [Number(m[1]), Number(m[2]), Number(m[3])];
    const dt = new Date(y, mo - 1, d);
    return dt.getFullYear() === y && dt.getMonth() === mo - 1 && dt.getDate() === d ? dt.getTime() : null;
  };

  // Rango [fromMs, toMs): «hasta» es inclusivo, o sea hasta el fin de ese día. { fromMs, toMs, error? }.
  const dateBounds = (fromStr, toStr) => {
    const blank = (v) => String(v ?? "").trim() === "";
    let fromMs = null;
    let toMs = null;
    if (!blank(fromStr)) {
      fromMs = parseDMY(fromStr);
      if (fromMs === null) return { fromMs: null, toMs: null, error: "La fecha «desde» debe ser DD-MM-AAAA." };
    }
    if (!blank(toStr)) {
      const t = parseDMY(toStr);
      if (t === null) return { fromMs: null, toMs: null, error: "La fecha «hasta» debe ser DD-MM-AAAA." };
      const next = new Date(t);
      next.setDate(next.getDate() + 1);
      toMs = next.getTime();
    }
    if (fromMs !== null && toMs !== null && fromMs >= toMs) return { fromMs: null, toMs: null, error: "«Hasta» es anterior a «desde»." };
    return { fromMs, toMs };
  };

  // filter: { pointId, field, origin, fromMs, toMs } (todo opcional).
  const historyMatches = (entry, filter) => {
    if (!entry) return false;
    const f = filter || {};
    if (f.pointId && String(entry.pointId) !== String(f.pointId)) return false;
    if (f.field && entry.field !== f.field) return false;
    if (f.origin && entry.origin !== f.origin) return false;
    if (f.fromMs !== null && f.fromMs !== undefined || f.toMs !== null && f.toMs !== undefined) {
      const t = new Date(entry.at).getTime();
      if (Number.isNaN(t)) return false;
      if (f.fromMs !== null && f.fromMs !== undefined && t < f.fromMs) return false;
      if (f.toMs !== null && f.toMs !== undefined && t >= f.toMs) return false;
    }
    return true;
  };

  // Valor de una entrada de historial para mostrarlo: vacío = «—»; [lon, lat] = «lat, lon».
  const formatValue = (v) => {
    if (v === null || v === undefined || v === "") return "—";
    if (typeof v === "boolean") return v ? "sí" : "no";
    if (Array.isArray(v)) {
      if (v.length === 2 && v.every((n) => typeof n === "number" && Number.isFinite(n))) return v[1].toFixed(5) + ", " + v[0].toFixed(5);
      return v.length ? v.map((x) => (x !== null && typeof x === "object" ? JSON.stringify(x) : String(x))).join(", ") : "—";
    }
    return typeof v === "object" ? JSON.stringify(v) : String(v);
  };

  // «tabla-20261204…-ab12c» -> «tabla …2c»: la clase del lote y el final de su identificador (el id completo va de tooltip).
  const batchLabel = (id) => {
    const s = String(id ?? "");
    return s ? s.split("-")[0] + " …" + s.slice(-5) : "";
  };

  window.__C_REVIEW = {
    formatValue, batchLabel,
    ORIGIN_LABEL, FIELD_LABELS, fieldLabel, originLabel, provenanceMark, formatDistance, discrepancyRows,
    parseThreshold, batchByThreshold, parseDMY, dateBounds, historyMatches
  };
})();
