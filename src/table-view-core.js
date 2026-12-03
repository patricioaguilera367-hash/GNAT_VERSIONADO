(() => {
  "use strict";

  // R24 — Núcleo puro de la «Vista tabla» (Tabulator, sólo lectura). Sin DOM ni Tabulator:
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

  // La casilla del cajón no existe en la vista: la selección con casillas es del cajón y
  // la vista no escribe nada (R24·S3).
  const VIEW_EXCLUDED = new Set(["check"]);

  // Una fila se identifica por su posición en state.points (los equipos de apertura
  // comparten código con su poste: el código no es llave) o, para un poste de red, por su
  // código, que la unión de postes de red ya garantiza único.
  const pointKey = (idx) => `p${idx}`;
  const poleKey = (code) => `n${code}`;

  // `columns` es la lista que la app ya ordenó y filtró (columnas ocultas, supervisor
  // múltiple). `cellFormatters` es un mapa id -> formateador de celda que pone la app.
  const buildColumns = (columns, cellFormatters = {}) =>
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
        return def;
      });

  // `items`: filas del proyecto (ol.Feature) o postes de red ya envueltos con
  // `networkPoleRow` (traen `.pole`). deps = { columnValues, getPointColor, indexOf,
  // zoneMeta(id) -> {name,color}, supMeta(f) -> {color}, statusMeta(f) -> {color} }.
  const buildRows = (items, deps) => {
    const { columnValues, getPointColor, indexOf, zoneMeta, supMeta, statusMeta } = deps;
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
        coci: one(f, "coci")
      };
    });
  };

  // Dos juegos de filas son iguales si dicen lo mismo en el mismo orden: así un clic de
  // fila, que repinta todo, no reemplaza los datos ni mueve el desplazamiento.
  const rowsSignature = (rows) => JSON.stringify(rows);

  window.__C_TABLE_VIEW = { buildColumns, buildRows, rowsSignature, pointKey, poleKey, SORTERS, VIEW_EXCLUDED };
})();
