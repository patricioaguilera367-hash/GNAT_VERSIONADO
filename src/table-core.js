(() => {
  "use strict";

  // R8 — Núcleo de tabla y color. Las funciones que ya tienen cobertura en el arnés
  // (`color-by-check` y `table-align-check`) viven acá, fuera del IIFE de app.js.
  // Es un script clásico (sin import/export): expone una fábrica en window.__C_TABLE_CORE,
  // igual que src/catalogs.js expone window.__C_CATALOGS. app.js la invoca con el estado
  // y los helpers que antes cerraban sobre su IIFE, y recibe las funciones listas.
  const createTableCore = (env) => {
    const {
      state,
      isHex,
      getPointCode,
      UNASSIGNED_ZONE_COLOR,
      OPENING_COLOR,
      EMPTY_FILTER_KEY,
      LEGACY_COLOR_TO_SUP,
      HIGH_CONTRAST_PALETTE,
      DEFAULT_SUPERVISORS,
      foldText
    } = env;

    const getPointZoneIds = (f) => {
      const explicit = Array.isArray(f.get("bloques")) ? f.get("bloques") : [];
      const primary = String(f.get("bloqueId") || "").trim();
      const all = [...new Set([primary, ...explicit].filter(Boolean))];
      if (f.get("tipo") === "APERTURA") {
        const apId = String(f.get("id"));
        const derived = state.points
          .filter(p => p.get("tipo") !== "APERTURA" && p.get("bloqueId") && (p.get("aperturasIds") || []).includes(apId))
          .map(p => String(p.get("bloqueId")));
        return [...new Set([...all, ...derived].filter(Boolean))];
      }
      return all;
    };

    const getSupId = (f) => {
      const raw = String(f.get("supervisorId") || f.get("bloque") || "default").trim();
      if (state.supervisors.has(raw)) return raw;
      if (LEGACY_COLOR_TO_SUP[raw]) return LEGACY_COLOR_TO_SUP[raw];
      for (const s of state.supervisors.values()) {
        if (s.initials.toUpperCase() === raw.toUpperCase() || s.name.toLowerCase() === raw.toLowerCase()) {
          return s.id;
        }
      }
      return "default";
    };

    // S25: el resumen del punto en una línea. Lo usan la nube del renglón y la columna de
    // código en vista compacta: es el mismo texto, definido una sola vez.
    // El código de S/E se guarda con su prefijo («SSEE F51742»); acá se rotula UNA vez, tenga
    // o no el prefijo. Anteponerlo a ciegas daba «SSEE SSEE F51742».
    const sseeLabel = (code) => {
      const bare = String(code || "").replace(/^\s*SSEE\s+/i, "").trim();
      return bare ? `SSEE ${bare}` : "";
    };
    const compactSummary = (f) => {
      const zs = getPointZoneIds(f);
      const supObj = state.supervisors.get(getSupId(f)) || {};
      const stObj = state.statuses.get(f.get("estadoEjec") || "pendiente");
      return [
        sseeLabel(f.get("sseeCode")),
        zs.length ? zs.join(" · ") : "",
        supObj.initials || "",
        stObj ? stObj.name : ""
      ].filter(Boolean).join("  ·  ");
    };

    const getPointColor = (f) => {
      const custom = f.get("colorPersonalizado");
      // S31: el modo elegido es EL canal de color y manda sobre todo, incluido el color
      // personalizado. «Propio» existe para ver esa marca manual; fuera de ese modo,
      // elegir «Supervisor» tiene que dar supervisor. Antes el color propio se
      // superponía a los cuatro modos: un punto pintado a mano alguna vez nunca volvía
      // a su canal, y Alt+1..4 no lo alcanzaba.
      if (state.colorBy === "propio") return isHex(custom) ? custom : UNASSIGNED_ZONE_COLOR;
      // Una apertura es un equipo, no un punto de zona: su color lo dice el tipo, y su
      // forma ya la distingue en el mapa.
      if (f.get("tipo") === "APERTURA") return OPENING_COLOR;
      if (state.colorBy === "estado") {
        const st = state.statuses.get(f.get("estadoEjec") || "pendiente");
        return st && isHex(st.color) ? st.color : UNASSIGNED_ZONE_COLOR;
      }
      if (state.colorBy === "supervisor") {
        const sup = state.supervisors.get(getSupId(f));
        return sup && isHex(sup.color) ? sup.color : UNASSIGNED_ZONE_COLOR;
      }
      const zids = getPointZoneIds(f);
      // Prioridad visual: F (Faena) > T (Trabajo) > D (Desconectada) > otras zonas
      const priority = ["F", "T", "D"];
      for (const pid of priority) {
        if (zids.includes(pid) && state.zones.has(pid)) return state.zones.get(pid).color;
      }
      if (zids.length && state.zones.has(zids[0])) {
        return state.zones.get(zids[0]).color || HIGH_CONTRAST_PALETTE[0];
      }
      return UNASSIGNED_ZONE_COLOR;
    };

    // S22: el valor que una fila muestra para una columna vive en un solo lugar. La celda
    // y el filtro de columna leen de acá, así el filtro jamás puede discrepar de lo que la
    // celda enseña. Devuelve una lista porque una columna como Zona puede traer varios.
    const columnValues = (f, colId) => {
      // Un poste de red no tiene supervisor ni estado de ejecución: vacío, no un valor inventado.
      if ((colId === "sup" || colId === "estado") && f.get("tipo") === "INTERMEDIO") return [""];
      switch (colId) {
        case "numero": return [String(f.get("rolPT") || f.get("numero") || "")];
        case "codigo": return [getPointCode(f)];
        case "zona": return getPointZoneIds(f);
        // Columna virtual (sin encabezado): el tipo de elemento. Un remate es también un
        // punto, así que trae dos valores y el chip «Postes» lo incluye sin regla aparte.
        case "tipo": {
          if (f.get("tipo") === "INTERMEDIO") return ["INTERMEDIO"]; // poste de red (R12)
          if ((f.get("tipo") || "PUNTO") === "APERTURA") return ["APERTURA"];
          return f.get("esRemate") ? ["REMATE", "PUNTO"] : ["PUNTO"];
        }
        case "sup": {
          const s = state.supervisors.get(getSupId(f)) || DEFAULT_SUPERVISORS[0];
          return [String(s.initials || "")];
        }
        case "estado": {
          const s = state.statuses.get(f.get("estadoEjec") || "pendiente");
          return [s ? s.name : ""];
        }
        case "equipo": return [String(f.get("gnatMeta")?.deviceDisplay || "")];
        case "dist": {
          const dm = f.get("gnatMeta")?.distMeters;
          return [Number.isFinite(dm) ? `${Math.round(dm)} m` : ""];
        }
        case "coci": return [String(f.get("gnatMeta")?.coci3f || "")];
        default: return [];
      }
    };

    // S22: un solo predicado decide si una fila pasa los filtros de columna. Los valores
    // se comparan plegados (sin tildes ni mayúsculas), igual que el buscador.
    function matchesColumnFilters(f) {
      for (const [colId, filter] of state.columnFilters) {
        if (!filter) continue; // null = sin filtro en esta columna
        const vals = columnValues(f, colId).map((v) => foldText(String(v)));
        const nonEmpty = vals.filter((v) => v !== "");
        if (nonEmpty.length === 0) {
          // Sin valor: sólo pasa si el usuario marcó "(Vacías)".
          if (!filter.has(EMPTY_FILTER_KEY)) return false;
          continue;
        }
        if (!nonEmpty.some((v) => filter.has(v))) return false;
      }
      return true;
    }

    // Edita un filtro de inclusión (Set de claves visibles, o null = sin filtro) mostrando u
    // ocultando una clave. `allKeys` es toda clave posible: si tras el cambio están todas
    // visibles, el filtro deja de existir (null) en vez de quedar como un conjunto lleno que
    // miente diciendo que hay un filtro activo. Un solo dueño de esta regla: los popovers de
    // chips y la creación de estados la usan en vez de reescribirla cada uno.
    function withKeyVisible(current, allKeys, key, on) {
      const next = new Set(current || allKeys);
      if (on) next.add(key);
      else next.delete(key);
      return allKeys.every((k) => next.has(k)) ? null : next;
    }

    // R12 — Postes de la red: lo descubierto al recorrer (graphNodes) + lo precargado
    // (gnat_catalog) son UN concepto en la vista. Funciones puras: no mutan sus entradas ni
    // escriben en el proyecto (graphNodes sigue siendo sólo lo del recorrido).
    // Unión por código; el recorrido gana un duplicado; se excluyen los códigos que ya son
    // filas de la tabla de trabajo (`pointCodes`, en mayúsculas).
    const unionNetworkPoles = (graphNodes, cached, pointCodes) => {
      const taken = new Set([...(pointCodes || [])].map((c) => String(c).toUpperCase()));
      const out = [];
      const add = (n, origen) => {
        const code = String((n && n.code) || "").toUpperCase();
        const ll = n && n.lonlat;
        if (!code || taken.has(code) || !Array.isArray(ll) || ll.length !== 2 || !Number.isFinite(ll[0]) || !Number.isFinite(ll[1])) return;
        taken.add(code);
        out.push({ code, lonlat: [ll[0], ll[1]], coci3f: n.coci3f || "", sseeCode: n.sseeCode || "", origen });
      };
      for (const n of graphNodes || []) add(n, "recorrido");
      for (const n of cached || []) add(n, "precarga");
      return out;
    };

    // Objeto liviano con la interfaz get(k) de una fila: así columnValues /
    // matchesColumnFilters / el buscador lo tratan como a cualquier otra fila.
    const networkPoleRow = (p) => {
      const props = { tipo: "INTERMEDIO", esIntermedio: true, codigo: p.code, numero: "", sseeCode: p.sseeCode, gnatMeta: { coci3f: p.coci3f }, origen: p.origen };
      return { get: (k) => props[k], pole: p };
    };

    // Regla (R12 S2): el chip «Postes de red» es un interruptor PROPIO. Apagado, no se ve
    // ninguno. Encendido, pasan por el mismo pipeline de filtros que cualquier fila
    // (`filterRows` recibe filas y devuelve las que pasan) con tipo = INTERMEDIO: un filtro de
    // tipo que no lista INTERMEDIO los oculta; jamás los muestra por accidente.
    const selectNetworkPoles = (poles, show, filterRows) => {
      if (!show) return [];
      return filterRows(poles.map(networkPoleRow)).map((r) => r.pole);
    };

    return { unionNetworkPoles, networkPoleRow, selectNetworkPoles, getPointZoneIds, getSupId, compactSummary, getPointColor, columnValues, matchesColumnFilters, withKeyVisible };
  };

  // R21·C2 — ancho del panel de la tabla. Función pura y único dueño de los límites:
  // mínimo fijo, máximo = ancho de la ventana menos un margen. En compacta el ancho es
  // fijo (`compactWidth`) y lo arrastrado se ignora; en normal manda lo arrastrado y, sin
  // arrastre, el nominal de la app.
  const PANEL_MIN_WIDTH = 260;
  const PANEL_VIEWPORT_MARGIN = 40;
  const drawerWidthFor = ({ compact, compactWidth, draggedWidth, viewportWidth, nominal }) => {
    const max = Math.max(PANEL_MIN_WIDTH, viewportWidth - PANEL_VIEWPORT_MARGIN);
    const want = draggedWidth || (compact ? compactWidth : nominal);
    return Math.max(PANEL_MIN_WIDTH, Math.min(max, want));
  };

  // R23·T23g — revertir el movimiento de vista causado por una fila. Funciones puras, único dueño.
  // `viewReturn` = {idx, center, zoom, kind} o null. La vista guardada es siempre la previa al
  // PRIMER movimiento de esa fila: sólo se guarda si no hay ya una guardada para el mismo idx.
  const shouldSaveView = (viewReturn, idx) => !(viewReturn && viewReturn.idx === idx);
  // Localizar la fila idx: si ya la centró esta acción (kind 'center') vuelve a la vista previa;
  // si no, centra (y guarda la vista previa salvo que ya esté guardada para esa fila).
  const decideLocate = (viewReturn, idx) => {
    if (viewReturn && viewReturn.idx === idx && viewReturn.kind === 'center') return { action: 'revert', save: false };
    return { action: 'center', save: shouldSaveView(viewReturn, idx) };
  };

  // R25·S6 — el alcance (Todos | Postes | Aperturas) y las fichas de filtros activos se DERIVAN del estado
  // que ya filtra (columnFilters["tipo"], columnFilters, búsqueda, áreas de zona ocultas); no son un modelo
  // de filtro nuevo. Puras y únicas dueñas: la interfaz sólo las dibuja y escribe de vuelta el mismo estado.
  const SCOPE_KEYS = { postes: "punto", aperturas: "apertura" };
  const scopeOf = (tipo) => {
    const p = Boolean(tipo && tipo.has("punto"));
    const a = Boolean(tipo && tipo.has("apertura"));
    return p && a ? "mixto" : p ? "postes" : a ? "aperturas" : "todos";
  };
  // Reemplaza el alcance conservando Remates (que se combina). Devuelve null cuando no queda nada que filtrar.
  const setScope = (tipo, scope) => {
    const next = new Set(tipo || []);
    next.delete("punto");
    next.delete("apertura");
    if (SCOPE_KEYS[scope]) next.add(SCOPE_KEYS[scope]);
    return next.size ? next : null;
  };
  const TOKEN_MAX_VALUES = 3;
  const buildFilterTokens = ({ columnFilters, search, hiddenZoneAreas, columnLabel, valueLabel }) => {
    const tokens = [];
    for (const [colId, filter] of columnFilters) {
      if (!filter) continue;
      // El alcance puro ya se ve en el segmentado: una ficha más sería la misma información dos veces.
      if (colId === "tipo" && scopeOf(filter) !== "mixto" && !filter.has("remate")) continue;
      // valueLabel devuelve "" para un valor que ningún punto tiene (p. ej. «sin estado» cuando todos tienen estado): no se nombra.
      const names = [...filter].map((k) => valueLabel(colId, k)).filter(Boolean);
      if (names.length === 0) names.push("(ninguno)");
      const shown = names.slice(0, TOKEN_MAX_VALUES).join(", ");
      const extra = names.length > TOKEN_MAX_VALUES ? ` +${names.length - TOKEN_MAX_VALUES}` : "";
      tokens.push({ id: "col:" + colId, kind: "column", colId, label: `${columnLabel(colId)}: ${shown}${extra}` });
    }
    const q = String(search || "").trim();
    if (q) tokens.push({ id: "search", kind: "search", colId: "", label: `Búsqueda: ${q.length > 24 ? q.slice(0, 24) + "…" : q}` });
    if (hiddenZoneAreas > 0) tokens.push({ id: "areas", kind: "areas", colId: "", label: `Áreas de zona ocultas: ${hiddenZoneAreas}` });
    return tokens;
  };

  // Rango de selección (Shift+clic): se toma sobre el orden que el humano VE (tabla ordenada y filtrada),
  // nunca sobre el orden de carga de los puntos. null = ancla u objetivo fuera de lo visible.
  const rangeBetween = (displayOrder, anchor, target) => {
    const a = displayOrder.indexOf(anchor);
    const b = displayOrder.indexOf(target);
    if (a < 0 || b < 0) return null;
    return displayOrder.slice(Math.min(a, b), Math.max(a, b) + 1);
  };
  window.__C_TABLE_CORE = { createTableCore, drawerWidthFor, PANEL_MIN_WIDTH, decideLocate, shouldSaveView, scopeOf, setScope, buildFilterTokens, rangeBetween };
})();
