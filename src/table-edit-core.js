(() => {
  "use strict";

  // R26 · S1-S3 — Núcleo puro de la puerta de escritura de la Vista tabla. Sin DOM ni estado: decide
  // QUÉ cambio se acepta (política de campos, validación, catálogo, unicidad del código) y devuelve el
  // plan; app.js (applyTableEdits) lo aplica con las funciones dueñas, en UN lote de historial y UN paso
  // de deshacer. La política es la de field-policy-core (único dueño de «de qué clase es cada campo»);
  // la unicidad de postes es la de reconcile-core.findDuplicatePoles. Expone window.__C_TABLE_EDIT.

  // Columna de la vista -> campo que se escribe. zona/sup/estado son columnas derivadas (clase D): lo
  // que se escribe es la asignación de clase B que las produce.
  const COLUMN_FIELD = { numero: "numero", codigo: "codigo", zona: "bloqueId", sup: "supervisorId", estado: "estadoEjec", codigoTerreno: "codigoTerreno", colorPersonalizado: "colorPersonalizado", observaciones: "observaciones" };
  const CATALOG_OF = { zona: "zones", sup: "supervisors", estado: "statuses" };
  // Qué campos se pueden escribir desde la tabla: libres (C) y asignaciones (B) de esta lista; el resto es
  // de GNAT, derivado o se edita en la ficha del punto.
  const EDITABLE_FIELDS = new Set(["numero", "codigo", "codigoTerreno", "colorPersonalizado", "bloqueId", "supervisorId", "estadoEjec"]);

  // De dónde viene cada columna bloqueada (se suma al motivo de la política).
  const SOURCE = {
    equipo: "Lo trae GNAT (equipo de protección); se corrige en la ficha del punto o al sincronizar.",
    dist: "Se calcula con la red de GNAT; cambia solo al sincronizar.",
    coci: "Lo trae GNAT (cocina de la red); cambia solo al sincronizar."
  };
  const GENERIC_SOURCE = "Lo trae o lo calcula GNAT; no se escribe a mano.";

  const policyOf = (field) => window.__C_FIELD_POLICY.policyOf(field);
  const fieldOf = (column) => COLUMN_FIELD[column] || column;
  const canEdit = (column) => {
    const field = fieldOf(column);
    const p = policyOf(field);
    return Boolean(p) && EDITABLE_FIELDS.has(field) && !p.readOnly && (p.cls === "B" || p.cls === "C");
  };

  // Por qué una columna/campo está bloqueado: la política dice el porqué; SOURCE, de dónde viene.
  const lockReason = (column) => {
    if (column === "observaciones") return "Las observaciones son una lista con fecha: se editan en la ficha del punto.";
    const field = fieldOf(column);
    const p = policyOf(field);
    if (!p) return "El campo " + column + " no tiene política declarada: no se escribe desde la tabla.";
    if (p.cls === "A" && p.rule === "coordinate") return "La coordenada nunca se escribe a mano: " + p.reason;
    if (p.cls === "A" || p.cls === "D" || p.cls === "H") return p.reason + " " + (SOURCE[column] || GENERIC_SOURCE);
    return p.reason + " No se edita desde la tabla: usá la ficha del punto.";
  };

  // Resumen para la vista: { [columna]: { editable } | { locked, reason } }.
  const columnSpecs = (columnIds, getCatalogs) => {
    const out = {};
    for (const id of columnIds || []) {
      if (id === "check") continue;
      if (!canEdit(id)) { out[id] = { locked: true, reason: lockReason(id) }; continue; }
      const cat = CATALOG_OF[id];
      if (!cat) {
        out[id] = { editable: true, editor: "input", editorParams: { elementAttributes: { autocomplete: "off" } } };
        continue;
      }
      out[id] = {
        editable: true,
        editor: "list",
        editorParams: () => {
          const list = (getCatalogs()[cat] || []).map((e) => ({ label: e.name || e.id, value: e.id }));
          return { values: id === "zona" ? [{ label: "(sin zona)", value: "" }, ...list] : list, listOnEmpty: true };
        }
      };
    }
    return out;
  };

  const fold = (v) => String(v ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/\s+/g, " ").trim().toLowerCase();

  // Un valor de catálogo es un id o un nombre (o iniciales) igual salvo mayúsculas, tildes y espacios.
  // Devuelve { entry } | { error }.
  const resolveCatalog = (list, raw) => {
    const key = fold(raw);
    const rows = Array.isArray(list) ? list : [];
    const byId = rows.filter((e) => fold(e.id) === key);
    if (byId.length === 1) return { entry: byId[0] };
    const byName = rows.filter((e) => fold(e.name) === key || (e.initials && fold(e.initials) === key));
    if (byName.length === 1) return { entry: byName[0] };
    if (byName.length > 1 || byId.length > 1) return { error: "«" + String(raw).trim() + "» coincide con más de una entrada del catálogo" };
    return { error: "«" + String(raw).trim() + "» no existe en el catálogo (crear entradas no se hace desde la tabla)" };
  };

  const HEX = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i;
  const normHex = (v) => {
    const s = String(v).trim();
    if (!HEX.test(s)) return null;
    const h = s.slice(1).toUpperCase();
    return "#" + (h.length === 3 ? h.split("").map((c) => c + c).join("") : h);
  };
  const isEmpty = (v) => v === null || v === undefined || String(v).trim() === "";

  // Valida y normaliza el valor de un campo libre. Devuelve { value } | { error }.
  const validateFree = (field, raw) => {
    if (field === "numero") {
      if (isEmpty(raw)) return { value: "" };
      const s = String(raw).trim();
      if (!/^\d+$/.test(s)) return { error: "el número debe ser un entero mayor o igual a 0 (o vacío)" };
      return { value: Number(s) };
    }
    if (field === "colorPersonalizado") {
      if (isEmpty(raw)) return { value: "" };
      const hex = normHex(raw);
      return hex ? { value: hex } : { error: "el color debe ser hexadecimal (#RGB o #RRGGBB) o vacío" };
    }
    if (field === "codigoTerreno") return { value: String(raw ?? "").trim().toUpperCase() };
    return { error: "campo sin validación: " + field };
  };

  // changes: [{ key, field(columna o campo), value }].
  // deps: { rowOf(key) -> { idx, kind, tipo, codigo, current } | null, catalogs() -> { zones, supervisors, statuses },
  //         normalizeCode(raw) -> string, points() -> [{ id, code, tipo }] (proyecto), describe(key) -> texto,
  //         currentValue(key, field) -> valor actual }.
  // Devuelve { accepted: [{ key, idx, column, field, value }], skipped: [{ key, field, reason }] }.
  const plan = (changes, deps) => {
    const RECON = window.__C_RECONCILE;
    const accepted = [];
    const skipped = [];
    const codeOverride = new Map(); // key -> código ya aceptado en este mismo lote
    const catalogs = deps.catalogs();
    const skip = (c, reason) => skipped.push({ key: c.key, field: c.field, reason });

    for (const c of Array.isArray(changes) ? changes : []) {
      const row = deps.rowOf(c.key);
      if (!row) { skip(c, "la fila ya no existe"); continue; }
      if (row.kind === "red") { skip(c, "es un poste de la red de GNAT, no un punto del proyecto: no se edita"); continue; }
      const column = c.field;
      const field = fieldOf(column);
      if (!canEdit(column)) { skip(c, lockReason(column)); continue; }
      if ((column === "sup" || column === "estado") && row.tipo === "INTERMEDIO") { skip(c, "un poste de red no tiene supervisor ni estado de ejecución"); continue; }

      let value;
      if (CATALOG_OF[column]) {
        if (isEmpty(c.value)) {
          if (column !== "zona") { skip(c, column === "sup" ? "el supervisor no puede quedar vacío: elegí uno del catálogo" : "el estado no puede quedar vacío: elegí uno del catálogo"); continue; }
          value = "";
        } else {
          const r = resolveCatalog(catalogs[CATALOG_OF[column]], c.value);
          if (r.error) { skip(c, r.error); continue; }
          value = r.entry.id;
        }
      } else if (field === "codigo") {
        if (isEmpty(c.value)) { skip(c, "el código no puede quedar vacío"); continue; }
        value = String(deps.normalizeCode(c.value) || "").trim();
        if (!value) { skip(c, "el código no puede quedar vacío"); continue; }
        if (row.tipo !== "APERTURA") {
          const list = deps.points().map((p) => (codeOverride.has(p.id) ? { ...p, code: codeOverride.get(p.id) } : p))
            .map((p) => (p.id === c.key ? { ...p, code: value } : p));
          const group = RECON.findDuplicatePoles(list).find((g) => g.entries.some((e) => e.id === c.key) && g.code === value.trim().toUpperCase());
          const other = group && group.entries.find((e) => e.id !== c.key);
          if (other) {
            skip(c, "el código " + value + " ya es del poste " + deps.describe(other.id) + "; esta fila es " + deps.describe(c.key) + ". No se fusiona en silencio: cambiá uno de los dos.");
            continue;
          }
        }
        codeOverride.set(c.key, value);
      } else {
        if (field === "numero" && !isEmpty(row.rolPT)) { skip(c, "este punto muestra su Rol PT («" + row.rolPT + "») en la columna N°: se edita en la ficha del punto"); continue; }
        const r = validateFree(field, c.value);
        if (r.error) { skip(c, r.error); continue; }
        value = r.value;
      }
      const current = deps.currentValue(c.key, field);
      if (JSON.stringify(current ?? "") === JSON.stringify(value)) { skip(c, "sin cambio"); continue; }
      accepted.push({ key: c.key, idx: row.idx, column, field, value });
    }
    return { accepted, skipped };
  };

  window.__C_TABLE_EDIT = { COLUMN_FIELD, CATALOG_OF, EDITABLE_FIELDS, canEdit, lockReason, columnSpecs, resolveCatalog, validateFree, fold, plan };
})();
