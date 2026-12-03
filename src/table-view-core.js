(() => {
  "use strict";

  // R24 — Núcleo puro de la «Vista tabla» (Tabulator; editable sólo a través de la puerta de table-edit-core). Sin DOM ni Tabulator:
  // convierte lo que ya decide la app en filas y definiciones de columna. Expone
  // window.__C_TABLE_VIEW; app.js monta la biblioteca y pinta las celdas.
  //
  // Una regla, un dueño: ningún valor de celda ni color se calcula acá. `columnValues` y
  // `getPointColor` (table-core.js) son los de la tabla del cajón y llegan por `deps`; esta
  // vista sólo los reúne. Si una columna cambia de significado, cambia en table-core y las
  // dos tablas la heredan.

  // Orden por columna: el sorter de Tabulator que corresponde al tipo del valor. «dist» es
  // «123 m»: el sorter numérico lee el número inicial.
  const SORTERS = {
    numero: "alphanum",
    codigo: "alphanum",
    zona: "string",
    sup: "string",
    estado: "string",
    equipo: "string",
    dist: "number",
    coci: "alphanum"
  };

  // La casilla del cajón no existe en la vista: la selección con casillas es del cajón.
  const VIEW_EXCLUDED = new Set(["check"]);

  // Una fila se identifica por su posición en state.points (los equipos de apertura
  // comparten código con su poste: el código no es llave) o, para un poste de red, por su
  // código, que la unión de postes de red ya garantiza único.
  const pointKey = (idx) => `p${idx}`;
  const poleKey = (code) => `n${code}`;

  // `columns` es la lista que la app ya ordenó y filtró (columnas ocultas, supervisor
  // múltiple). `cellFormatters` es un mapa id -> formateador de celda que pone la app.
  // `editSpecs` (opcional, de table-edit-core.columnSpecs): { id: {editable, editor, editorParams} | {locked, reason} }.
  // Sin él ninguna columna declara editor. Una columna bloqueada lleva candado (clase tv-locked) y su motivo
  // como tooltip de encabezado y de celda.
  // `markable` (opcional): ids de columna que llevan la marca de procedencia (R26 S5); la fila trae `prov[id] = {letter, title}`.
  const buildColumns = (columns, cellFormatters = {}, editSpecs = null, markable = null) =>
    (columns || [])
      .filter((c) => c && !VIEW_EXCLUDED.has(c.id))
      .map((c) => {
        const def = {
          title: c.label,
          field: c.id,
          headerSort: Boolean(c.sortKey),
          sorter: SORTERS[c.id] || "string",
          hozAlign: c.numeric ? "right" : "left",
          headerHozAlign: c.numeric ? "right" : "left",
          resizable: true
        };
        const w = parseInt(c.width, 10);
        if (Number.isFinite(w) && w > 0) def.width = w;
        else def.minWidth = 140; // la columna elástica (Código) conserva su piso
        if (cellFormatters[c.id]) def.formatter = cellFormatters[c.id];
        const spec = editSpecs && editSpecs[c.id];
        if (spec && spec.editable) {
          def.editor = spec.editor;
          if (spec.editorParams) def.editorParams = spec.editorParams;
          def.editable = (cell) => cell.getData().kind !== "red";
        } else if (spec && spec.locked) {
          def.cssClass = "tv-locked";
          def.headerTooltip = spec.reason;
          // Tabulator sólo pone el title del encabezado al pasar el mouse: se lo deja puesto, con el mismo texto del título.
          def.titleFormatter = (col) => { const t = col.getElement().ownerDocument.createElement("span"); t.textContent = c.label; t.title = spec.reason; return t; };
          const base = def.formatter;
          def.formatter = (cell, params, onRendered) => {
            const out = base ? base(cell, params, onRendered) : (() => { const t = cell.getElement().ownerDocument.createElement("span"); t.textContent = String(cell.getValue() ?? ""); return t; })();
            cell.getElement().setAttribute("title", spec.reason);
            return out;
          };
        }
        if (markable && markable.has(c.id)) {
          const inner = def.formatter;
          def.formatter = (cell, params, onRendered) => {
            const doc = cell.getElement().ownerDocument;
            const out = inner ? inner(cell, params, onRendered) : String(cell.getValue() ?? "");
            const mark = (cell.getData().prov || {})[c.id];
            if (!mark) return out;
            // El contenido sigue siendo el mismo (copiar y ordenar leen el dato, no el nodo); la letra sale por CSS.
            const wrap = doc.createElement("span");
            wrap.className = "tv-cell-prov";
            if (out && typeof out === "object" && out.nodeType) wrap.appendChild(out); else wrap.appendChild(doc.createTextNode(String(out ?? "")));
            const dot = doc.createElement("i");
            dot.className = "tv-prov tv-prov-" + mark.letter;
            dot.setAttribute("data-o", mark.letter);
            dot.setAttribute("title", mark.title);
            wrap.appendChild(dot);
            return wrap;
          };
        }
        return def;
      });

  // `items`: filas del proyecto (ol.Feature) o postes de red ya envueltos con
  // `networkPoleRow` (traen `.pole`). deps = { columnValues, getPointColor, indexOf,
  // zoneMeta(id) -> {name,color}, supMeta(f) -> {color}, statusMeta(f) -> {color} }.
  const buildRows = (items, deps) => {
    const { columnValues, getPointColor, indexOf, zoneMeta, supMeta, statusMeta, provenanceOf } = deps;
    const one = (f, id) => String(columnValues(f, id)[0] ?? "");
    return (items || []).map((f) => {
      const red = Boolean(f.pole);
      const idx = red ? -1 : indexOf(f);
      const zonaIds = columnValues(f, "zona");
      const sup = red ? null : supMeta(f);
      const st = red ? null : statusMeta(f);
      return {
        key: red ? poleKey(f.pole.code) : pointKey(idx),
        kind: red ? "red" : (f.get("tipo") === "APERTURA" ? "apertura" : "punto"),
        idx,
        color: red ? "" : getPointColor(f),
        numero: one(f, "numero"),
        codigo: one(f, "codigo"),
        zona: zonaIds.join(", "),
        zonas: zonaIds.map((id) => ({ id, name: (zoneMeta(id) || {}).name || id, color: (zoneMeta(id) || {}).color || "" })),
        sup: one(f, "sup"),
        supColor: sup ? sup.color || "" : "",
        estado: one(f, "estado"),
        estadoColor: st ? st.color || "" : "",
        equipo: one(f, "equipo"),
        dist: one(f, "dist"),
        coci: one(f, "coci"),
        // R26 S5: marca de procedencia por columna (sólo las que la app declara editables); un poste de red no tiene.
        prov: red || !provenanceOf ? {} : provenanceOf(f)
      };
    });
  };

  // Dos juegos de filas son iguales si dicen lo mismo en el mismo orden: así un clic de
  // fila, que repinta todo, no reemplaza los datos ni mueve el desplazamiento.
  const rowsSignature = (rows) => JSON.stringify(rows);

  window.__C_TABLE_VIEW = { buildColumns, buildRows, rowsSignature, pointKey, poleKey, SORTERS, VIEW_EXCLUDED };
})();
