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

  // Número escrito a la chilena: «1.234» (miles) y «12,0» / «1.234,5» (coma decimal). Devuelve el texto en
  // forma máquina («1234», «12», «1234.5»); lo que no tiene esa forma vuelve igual (la validación lo rechaza).
  const parseNumberCL = (raw) => {
    const s = String(raw ?? "").replace(/\s+/g, "");
    let t = null;
    if (/^\d{1,3}(\.\d{3})+(,\d+)?$/.test(s)) t = s.replace(/\./g, "").replace(",", ".");
    else if (/^\d+,\d+$/.test(s)) t = s.replace(",", ".");
    else return s;
    return /\./.test(t) && Number(t) % 1 === 0 ? String(Number(t)) : t;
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
      const s = parseNumberCL(raw);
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

  // ===== R26 S4 · pegar, rellenar y borrar (todo termina en plan() / applyTableEdits; aquí no se escribe nada) =====

  // Texto de Excel / portapapeles del sistema → filas de celdas. Tolera comillas, comilla escapada (""), saltos de línea y
  // tabuladores dentro de comillas, CRLF y el salto final que agrega Excel. Una fila vacía intermedia se conserva.
  const parseTSV = (text) => {
    const src = String(text ?? "");
    if (!src) return [];
    const rows = [];
    let row = [];
    let cell = "";
    let quoted = false;
    let atStart = true; // al comienzo de una celda: sólo ahí una comilla abre un bloque entrecomillado
    for (let i = 0; i < src.length; i++) {
      const ch = src[i];
      if (quoted) {
        if (ch === '"') {
          if (src[i + 1] === '"') { cell += '"'; i++; } else quoted = false;
        } else cell += ch;
        continue;
      }
      if (ch === '"' && atStart) { quoted = true; atStart = false; continue; }
      if (ch === "\t") { row.push(cell); cell = ""; atStart = true; continue; }
      if (ch === "\n" || ch === "\r") {
        if (ch === "\r" && src[i + 1] === "\n") i++;
        row.push(cell);
        rows.push(row);
        row = [];
        cell = "";
        atStart = true;
        continue;
      }
      cell += ch;
      atStart = false;
    }
    if (cell !== "" || row.length) { row.push(cell); rows.push(row); }
    return rows;
  };

  // Distancia de Levenshtein (único dueño: la usa la propuesta de corrección de catálogo).
  const editDistance = (a, b) => {
    const s = String(a ?? "");
    const t = String(b ?? "");
    if (s === t) return 0;
    if (!s.length) return t.length;
    if (!t.length) return s.length;
    let prev = Array.from({ length: t.length + 1 }, (_, j) => j);
    for (let i = 1; i <= s.length; i++) {
      const cur = [i];
      for (let j = 1; j <= t.length; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (s[i - 1] === t[j - 1] ? 0 : 1));
      prev = cur;
    }
    return prev[t.length];
  };

  const MAX_DISTANCE = 2;
  const MIN_SIMILARITY = 0.8;
  const CREATABLE = { zona: true, estado: true }; // lo que la app ya sabe crear (createZone / createStatus); supervisor no

  // Tres niveles para un valor de catálogo escrito a mano o pegado:
  //  1 igual salvo mayúsculas, tildes o espacios → { level: 1, entry, changed } (changed: el texto no era el nombre/id exacto)
  //  2 casi igual (distancia ≤ 2 y ≥ 80 % de parecido, mejor candidato único) → { level: 2, entry, distance }
  //  3 no existe → { level: 3 }.  Un valor que coincide con varias entradas: { level: 0, error }.
  const resolveCatalog3 = (list, raw) => {
    const rows = Array.isArray(list) ? list : [];
    const exact = resolveCatalog(rows, raw);
    if (exact.entry) {
      const t = String(raw ?? "").trim();
      return { level: 1, entry: exact.entry, changed: t !== exact.entry.id && t !== exact.entry.name };
    }
    if (/más de una/.test(exact.error || "")) return { level: 0, error: exact.error };
    const key = fold(raw);
    if (!key) return { level: 3 };
    let best = null;
    let tied = false;
    for (const e of rows) {
      let d = Infinity;
      for (const label of [e.name, e.id]) {
        const f = fold(label);
        if (f) d = Math.min(d, editDistance(key, f));
      }
      const longest = Math.max(key.length, ...[e.name, e.id].map((l) => fold(l).length));
      if (d > MAX_DISTANCE || 1 - d / longest < MIN_SIMILARITY) continue;
      if (!best || d < best.distance) { best = { entry: e, distance: d }; tied = false; } else if (d === best.distance && best.entry !== e) tied = true;
    }
    return best && !tied ? { level: 2, entry: best.entry, distance: best.distance } : { level: 3 };
  };

  // Matriz pegada + posición → celdas por IDENTIDAD de fila. view: { rowKeys (filas visibles en el orden de la vista:
  // orden y filtro ya aplicados), columns (columnas visibles), startRow, startCol, rangeRows?, rangeCols? }.
  // Un solo valor sobre un rango de varias celdas lo rellena. Lo que cae fuera de la tabla no crea puntos: se cuenta en `outside`.
  const pasteCells = (matrix, view) => {
    const cells = [];
    let outside = 0;
    const m = Array.isArray(matrix) ? matrix : [];
    const put = (r, c, raw) => {
      const key = view.rowKeys[r];
      const column = view.columns[c];
      if (key === undefined || column === undefined) { outside++; return; }
      cells.push({ key, column, raw: String(raw ?? "") });
    };
    const single = m.length === 1 && m[0].length === 1;
    const rr = Math.max(1, view.rangeRows || 1);
    const rc = Math.max(1, view.rangeCols || 1);
    if (single && rr * rc > 1) {
      for (let i = 0; i < rr; i++) for (let j = 0; j < rc; j++) put(view.startRow + i, view.startCol + j, m[0][0]);
    } else {
      m.forEach((line, i) => line.forEach((raw, j) => put(view.startRow + i, view.startCol + j, raw)));
    }
    return { cells, outside };
  };

  // Relleno (arrastrar el control de la esquina): repite el patrón del rango origen hacia abajo o a la derecha.
  // spec: { rowKeys, columns, source: { startRow, endRow, startCol, endCol }, direction: "down"|"right", count };
  // valueOf(key, column) da el valor de una celda origen.
  const fillCells = (spec, valueOf) => {
    const { rowKeys, columns, source: s, direction, count } = spec;
    const cells = [];
    let outside = 0;
    const nRows = s.endRow - s.startRow + 1;
    const nCols = s.endCol - s.startCol + 1;
    for (let j = 0; j < count; j++) {
      if (direction === "down") {
        const key = rowKeys[s.endRow + 1 + j];
        if (key === undefined) { outside++; continue; }
        const from = rowKeys[s.startRow + (j % nRows)];
        for (let c = s.startCol; c <= s.endCol; c++) cells.push({ key, column: columns[c], raw: String(valueOf(from, columns[c]) ?? "") });
      } else {
        const column = columns[s.endCol + 1 + j];
        if (column === undefined) { outside++; continue; }
        const fromCol = columns[s.startCol + (j % nCols)];
        for (let r = s.startRow; r <= s.endRow; r++) cells.push({ key: rowKeys[r], column, raw: String(valueOf(rowKeys[r], fromCol) ?? "") });
      }
    }
    return { cells, outside };
  };

  // Borrar un rango = escribir vacío en cada celda, por la puerta (lo bloqueado y el código se rechazan allí).
  const clearCells = (r) => {
    const cells = [];
    for (let i = r.startRow; i <= r.endRow; i++) for (let c = r.startCol; c <= r.endCol; c++) cells.push({ key: r.rowKeys[i], column: r.columns[c], raw: "" });
    return { cells, outside: 0 };
  };

  // Celdas crudas → cambios para la puerta, resolviendo los valores de catálogo en tres niveles. Nada se calla:
  //  notes.normalized (nivel 1 con cambio), notes.proposals (nivel 2, una por valor distinto), notes.unknown (nivel 3).
  // decisions: { proposals: { [id]: boolean (por defecto true) }, unknown: { [id]: { mode: "omit"|"map"|"create", target } } }.
  // Nunca crea: `creates` lista lo que el humano ELIGIÓ crear (el llamador lo crea con createZone/createStatus).
  const resolveBatch = (cells, catalogs, decisions) => {
    const dec = decisions || {};
    const changes = [];
    const skipped = [];
    const creates = [];
    const groups = { normalized: new Map(), proposals: new Map(), unknown: new Map() };
    const bump = (kind, id, make) => {
      const g = groups[kind].get(id) || make();
      g.count = (g.count || 0) + 1;
      groups[kind].set(id, g);
      return g;
    };
    const omit = (c, reason) => skipped.push({ key: c.key, field: c.column, reason });
    for (const c of cells) {
      const cat = CATALOG_OF[c.column];
      if (!cat || isEmpty(c.raw) || !canEdit(c.column)) { changes.push({ key: c.key, field: c.column, value: c.raw }); continue; }
      const list = (catalogs || {})[cat] || [];
      const id = c.column + "|" + fold(c.raw);
      const r = resolveCatalog3(list, c.raw);
      if (r.level === 0) { omit(c, r.error); continue; }
      if (r.level === 1) {
        if (r.changed) bump("normalized", id, () => ({ id, column: c.column, raw: String(c.raw).trim(), to: r.entry.name || r.entry.id }));
        changes.push({ key: c.key, field: c.column, value: r.entry.id });
        continue;
      }
      if (r.level === 2) {
        bump("proposals", id, () => ({ id, column: c.column, raw: String(c.raw).trim(), entry: r.entry, distance: r.distance }));
        if ((dec.proposals || {})[id] === false) omit(c, "corrección propuesta «" + String(c.raw).trim() + "» → «" + (r.entry.name || r.entry.id) + "» sin confirmar");
        else changes.push({ key: c.key, field: c.column, value: r.entry.id });
        continue;
      }
      const g = bump("unknown", id, () => ({ id, column: c.column, raw: String(c.raw).trim(), canCreate: Boolean(CREATABLE[c.column]) }));
      const d = (dec.unknown || {})[id] || { mode: "omit" };
      const target = d.mode === "map" ? list.find((e) => e.id === d.target) : null;
      if (d.mode === "create" && g.canCreate) {
        if (!creates.some((x) => x.id === id)) creates.push({ id, column: c.column, name: String(c.raw).trim() });
        changes.push({ key: c.key, field: c.column, value: String(c.raw).trim() });
      } else if (target) {
        changes.push({ key: c.key, field: c.column, value: target.id });
      } else {
        omit(c, "«" + String(c.raw).trim() + "» no existe en el catálogo (no se creó ni se asignó a otro valor)");
      }
    }
    return { changes, skipped, creates, notes: { normalized: [...groups.normalized.values()], proposals: [...groups.proposals.values()], unknown: [...groups.unknown.values()] } };
  };

  window.__C_TABLE_EDIT = { COLUMN_FIELD, CATALOG_OF, CREATABLE, EDITABLE_FIELDS, canEdit, lockReason, columnSpecs, resolveCatalog, resolveCatalog3, validateFree, parseNumberCL, parseTSV, editDistance, pasteCells, fillCells, clearCells, resolveBatch, fold, plan };
})();
