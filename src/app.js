/*
 * CENTRALITY LOCAL V10.2 (INTEGRATED GNAT DMS & D/T/F POLYGON ENGINE)
 * - 3 zonas espaciales: Barra superior + Dock inferior + Cajón lateral de tabla
 * - Motor GNAT integrado (svc_wmc.php): búsqueda con pin [F], caché de catálogo en IndexedDB,
 *   auto-descubrimiento de tramos MT (A->B), aperturas cercanas y remates aguas abajo
 * - Generación y edición independiente de polígonos para D (Zona desconectada), T (Zona de trabajo) y F (Punto de faenas)
 * - Editor de vértices nativo (arrastrar vértices, insertar punto medio, borrar con clic derecho, dibujar nuevo)
 *   con toggle para ocultar pines de postes y autoguardado real en IndexedDB y JSON
 */
(() => {
  "use strict";

  const frame = document.querySelector("iframe#content");
  if (!frame) {
    console.error("Centrality V10: Abre primero el módulo Mapas de Centrality.");
    return;
  }

  let w, map, ol, doc;
  try {
    w = frame.contentWindow;
    map = w.webMap_?.map;
    ol = w.ol;
    doc = w.document;
  } catch (e) {
    console.error("Centrality V10: No es posible acceder al mapa de Centrality:", e);
    return;
  }

  if (!map || !ol?.layer?.Vector || !ol?.source?.Vector || !ol?.format?.KML ||
      !ol?.Feature || !ol?.geom?.Point || !ol?.style?.Style || !ol?.style?.Circle ||
      !ol?.style?.Text || !ol?.style?.Fill || !ol?.style?.Stroke || !ol?.style?.RegularShape) {
    console.error("Centrality V10: OpenLayers no expone los componentes requeridos.");
    return;
  }

  // Migración en caliente si viene de una sesión previa en memoria
  const prevPoints = [];
  const prevZones = [];
  try {
    if (typeof w.__superponerKMZ?.getPuntos === "function") {
      for (const f of w.__superponerKMZ.getPuntos() || []) {
        const g = f.getGeometry?.();
        if (g?.getType?.() === "Point") {
          prevPoints.push({
            xy: g.getCoordinates().slice(0, 2),
            id: f.get("id"),
            numero: f.get("numero"),
            tipo: f.get("tipo") || "PUNTO",
            codigo: f.get("codigo"),
            bloqueId: f.get("bloqueId") || "",
            bloques: f.get("bloques") || [],
            aperturasIds: f.get("aperturasIds") || [],
            bloque: f.get("bloque") || "Sin asignar",
            tipoEquipo: f.get("tipoEquipo") || "",
            colorPersonalizado: f.get("colorPersonalizado") || ""
          });
        }
      }
    }
    if (typeof w.__superponerKMZ?.getBloques === "function") {
      prevZones.push(...(w.__superponerKMZ.getBloques() || []));
    }
  } catch (_) {}

  // Cerrar instancias previas limpiamente
  try { w.__centralityV10?.destroy?.(); } catch (_) {}
  try { w.__centralityToolsV1?.destroy?.(); } catch (_) {}
  try { w.__superponerKMZ?.cerrar?.(); } catch (_) {}
  try { w.__pruebaDetalleCentrality?.cerrar?.(); } catch (_) {}
  try { w.__centralityAtlasPDF?.destruir?.(); } catch (_) {}

  const ICONS = window.__C_ICONS || { svg: () => "", setIconBtn: (d, b, i, l) => { b.textContent = l || ""; return b; } };
  const CAT = window.__C_CATALOGS;
  const FPOL = window.__C_FIELD_POLICY;
  const RECON = window.__C_RECONCILE;
  const HIST = window.__C_HISTORY;
  const REVIEW = window.__C_REVIEW;
  const {
    HIGH_CONTRAST_PALETTE, DEFAULT_SUPERVISORS, LEGACY_COLOR_TO_SUP,
    PROTECTION_TYPES, EPT_TYPES, EQUIPMENT_TYPES,
    mapProtectionFromText, haversineMeters, extractLatLonFromLine,
    extractPointFromGeoJsonFeature, parseSmartTableText
  } = CAT;
  const iconHtml = (name, size = 14) => ICONS.svg(name, size);
  const setBtn = (btn, iconName, label = "", size = 14, chev = false) => ICONS.setIconBtn(doc, btn, iconName, label, size, chev);
  // R25·S5 — un solo dueño del rotulado de un botón sólo de ícono: title (tooltip) y aria-label (lector de pantalla) siempre juntos.
  const labelBtn = (btn, text) => { btn.title = text; btn.setAttribute("aria-label", text); return btn; };
  // R7 (ARCH-03) — el ancho del cajón (panel) tiene un solo dueño: se declara en
  // src/styles.js y se expone como window.__PANEL_WIDTH. Acá sólo se deriva; el CSS
  // del cajón y estos offsets ya no pueden quedar desincronizados.
  const PANEL_WIDTH = window.__PANEL_WIDTH;
  // R21·C2 — el ancho que toma el panel (nominal, arrastrado, compacto, límites) se decide en
  // una sola función pura de src/table-core.js; acá sólo se le pasan los datos.
  const { drawerWidthFor, decideLocate, shouldSaveView, rangeBetween } = window.__C_TABLE_CORE;
  // S23: una sola fuente para los modos de color: el valor, el nombre que muestra el toast, el
  // atajo y (R21·C4) cómo se llama en la leyenda lo que no tiene color propio de ese modo.
  // Vive acá arriba porque refreshAll —que dibuja la leyenda— puede correr durante el arranque.
  const COLOR_BY_OPTIONS = [
    { id: "zone", label: "Zona", hint: "Alt+1", unassigned: "Sin zona" },
    { id: "supervisor", label: "Supervisor", hint: "Alt+2", unassigned: "Sin supervisor" },
    { id: "estado", label: "Estado", hint: "Alt+3", unassigned: "Sin estado" },
    { id: "propio", label: "Color propio", hint: "Alt+4", unassigned: "Sin color" }
  ];
  // R21·C4 — leyenda de colores. La lógica es pura (src/legend-core.js); acá sólo se guarda y
  // se dibuja. El estado (normal / plegada / oculta) se recuerda entre sesiones en el
  // navegador: es una preferencia de vista, no un dato del proyecto, y no debe entrar al deshacer.
  const LEGEND_CORE = window.__C_LEGEND_CORE;
  const LEGEND_STORAGE_KEY = "centrality.legendMode";
  const readLegendMode = () => {
    try { return LEGEND_CORE.normalizeLegendMode(w.localStorage.getItem(LEGEND_STORAGE_KEY)); } catch (_) { return "normal"; }
  };
  const LEGEND_MODE_LABELS = { normal: "Normal", plegada: "Plegada", oculta: "Oculta" };
  const PANEL_RIGHT_GAP = 10;                                        // .drawer `right`
  const PANEL_FOOTPRINT = PANEL_WIDTH + PANEL_RIGHT_GAP;             // cajón + separación
  const PANEL_CENTER_OFFSET = PANEL_WIDTH / 2 + PANEL_RIGHT_GAP + 4; // centrado del punto
  const PANEL_FIT_RIGHT_PAD = PANEL_FOOTPRINT + 37;                  // aire para el encuadre
  // =========================================================================
  // 1. CONSTANTES (IMPORTADAS DESDE src/catalogs.js)
  // =========================================================================
  const OPENING_COLOR = "#DC2626";
  const ZONE_D_COLOR = "#7F1D1D"; // rojo oscuro: no puede empatar con OPENING_COLOR
  const UNASSIGNED_ZONE_COLOR = "#475569";
  const UMBRAL_ETIQUETA = 25;
  // S16: una sola definición de columnas. El <colgroup>, el encabezado y cada fila
  // salen de esta lista, así el ancho de una columna no se declara dos veces y no
  // puede diferir entre encabezado y cuerpo.
  // S17: un código de poste tiene mucha información asociada, así que las columnas que
  // la revelan vienen ocultas por defecto y se encienden desde el chip «Columnas».
  // `hiddenByDefault` es el único lugar donde se decide qué arranca oculto.
  const TABLE_COLUMNS = [
    { id: "check", label: "", width: "30px" },
    // El rótulo es "N°": «Rol» era la PK que se solapó con la numeración y sólo ensuciaba
    // el encabezado. El valor sigue siendo el mismo (rolPT cuando existe, si no el número).
    { id: "numero", label: "N°", width: "56px", sortKey: "numero", numeric: true },
    { id: "codigo", label: "Código", width: "", sortKey: "codigo" },
    { id: "zona", label: "Zona", width: "88px", sortKey: "zona" },
    // 60px porque el encabezado lleva dos marcas (orden y filtro) y "Sup.▴" se partía:
    // el ancho del dato no es el ancho del encabezado, y manda el mayor de los dos.
    { id: "sup", label: "Sup.", width: "60px", sortKey: "sup", requiresMultiSup: true },
    { id: "estado", label: "Estado", width: "112px", sortKey: "estado", hiddenByDefault: true },
    { id: "equipo", label: "Equipo", width: "132px", sortKey: "equipo", hiddenByDefault: true },
    { id: "dist", label: "Dist.", width: "68px", sortKey: "dist", hiddenByDefault: true, numeric: true },
    { id: "coci", label: "COCI_3F", width: "84px", sortKey: "coci", hiddenByDefault: true, numeric: true }
  ];
  const defaultHiddenColumns = () => TABLE_COLUMNS.filter(c => c.hiddenByDefault).map(c => c.id);
  // S19: la tabla no comprime una columna por debajo de lo legible. Si al revelar
  // columnas el ancho no alcanza, la tabla se ensancha y la barra desplaza: la columna
  // elástica (Código) conserva su piso en vez de quedar en "F…" o desaparecer.
  const CODE_COLUMN_MIN = 140;
  const tableMinWidth = (cols) =>
    cols.reduce((n, c) => n + (parseInt(c.width, 10) || 0), 0) + CODE_COLUMN_MIN;
  // R21·C2 — la vista compacta muestra sólo estas columnas y su ancho está FIJO a ellas:
  // las que tienen ancho propio, más lo que necesita el código con sus chips (la columna
  // elástica) y el marco del panel (borde + barra de desplazamiento).
  const COMPACT_COLUMN_IDS = ["check", "numero", "codigo"];
  const COMPACT_CODE_WIDTH = 190;
  const DRAWER_CHROME_WIDTH = 18;
  const compactPanelWidth = () =>
    TABLE_COLUMNS.filter(c => COMPACT_COLUMN_IDS.includes(c.id))
      .reduce((n, c) => n + (parseInt(c.width, 10) || 0), 0) + COMPACT_CODE_WIDTH + DRAWER_CHROME_WIDTH;
  // S18: el orden de las columnas es dato del proyecto, no del código. Una columna que
  // la lista guardada no conoce (recién agregada) entra al final en vez de desaparecer.
  const orderedTableColumns = () => {
    // S25: en vista compacta sólo quedan las dos columnas que identifican un punto.
    // Va acá y no en renderTable porque el orden es la única fuente de columnas.
    if (state.compactTable) {
      return TABLE_COLUMNS.filter(c => COMPACT_COLUMN_IDS.includes(c.id));
    }
    const byId = new Map(TABLE_COLUMNS.map(c => [c.id, c]));
    const seen = new Set();
    const out = [];
    for (const id of state.columnOrder) {
      const c = byId.get(id);
      if (c && !seen.has(id)) {
        out.push(c);
        seen.add(id);
      }
    }
    for (const c of TABLE_COLUMNS) if (!seen.has(c.id)) out.push(c);
    return out;
  };

  // R24: qué columnas se ven (orden del proyecto, supervisor sólo si hay varios, sin las ocultas).
  // Lo usan el cajón (renderTable) y la Vista tabla: un solo dueño de la regla.
  const visibleTableColumns = () =>
    orderedTableColumns().filter(c => (!c.requiresMultiSup || isMultiSupActive()) && !state.hiddenColumns.has(c.id));

  // =========================================================================
  // 2. ESTADO DE LA APLICACIÓN
  // =========================================================================
  // R6.6 — el id de proyecto no colisiona: el reloj es monotónico dentro de la sesión,
  // así dos proyectos creados en el mismo milisegundo obtienen ids distintos sin
  // cambiar el esquema `proj-<ms>`.
  let lastProjectIdMs = 0;
  function newProjectId(clock) {
    let ms = clock;
    if (ms <= lastProjectIdMs) ms = lastProjectIdMs + 1;
    lastProjectIdMs = ms;
    return "proj-" + ms;
  }
  let legend = null;           // R21·C4: la tarjeta; se crea con el resto de la interfaz
  let tableView = null;        // R24: la Vista tabla abierta (null = cerrada, sin DOM ni instancia)
  let tvArea = null;           // R24: área libre del mapa que syncLayoutToMapViewport mide
  const state = {
    projectId: newProjectId(Date.now()),
    projectName: "Proyecto sin título",
    dirty: false,
    points: [],             // Array<ol.Feature> (postes y aperturas)
    spans: [],              // Array<{ id, from, to, coords: [[lon,lat],[lon,lat]], display, voltage }> (vectores MT A->B)
    graphNodes: [],         // Array<{ code, lonlat, coci3f, sseeCode }> (postes descubiertos al recorrer; viaja en el proyecto. Lo precargado NUNCA entra acá: ver getNetworkPoles)
    zones: new Map([
      ["D", { id: "D", name: "Zona desconectada (D)", color: ZONE_D_COLOR, customRing: null }],
      ["T", { id: "T", name: "Zona de trabajo (T)", color: "#00C853", customRing: null }],
      ["F", { id: "F", name: "Punto de faenas (F)", color: "#FF6D00", customRing: null }]
    ]),
    supervisors: new Map(DEFAULT_SUPERVISORS.map(s => [s.id, { ...s }])),
    multiSupervisorEnabled: false,
    hiddenColumns: new Set(defaultHiddenColumns()),
    columnOrder: TABLE_COLUMNS.map(c => c.id),
    autoPrefixF: true,      // Pin [F] activo por defecto para Frontel
    selected: new Set(),    // Set<number> (indices in state.points)
    focused: -1,            // index in state.points
    cursorMode: "nav",      // "nav" | "box" | "add" | "link-opening" | "edit-poly" | "draw-poly"
    editingZoneId: null,    // ID de la zona cuyo polígono se está editando o dibujando
    drawingCoords: [],      // vértices temporales al dibujar polígono nuevo
    pendingLinkIndices: [], // indices waiting to be linked to clicked/created opening
    drawerOpen: true,
    collapsed: false,
    // Filtros dinámicos combinables
    search: "",
    // S14: conjunto aparte para el relleno de zona (los puntos se filtran por columnFilters["zona"]):
    // ocultar el área no oculta los puntos ni al revés.
    hiddenZoneAreas: new Set(),
    statuses: new Map([
      ["pendiente", { id: "pendiente", name: "Pendiente", color: "#64748B" }],
      ["en_ejecucion", { id: "en_ejecucion", name: "En ejecución", color: "#2563EB" }],
      ["ejecutado", { id: "ejecutado", name: "Ejecutado", color: "#16A34A" }],
      ["no_aplica", { id: "no_aplica", name: "No aplica ejecutar", color: "#D97706" }]
    ]),
    // S22: filtro por columna (autofiltro de Excel). La clave es el id de columna;
    // null/ausente = sin filtro en esa columna, Set vacío = nada pasa. Los chips de
    // filtro son el resumen de este estado, no un segundo mecanismo paralelo.
    columnFilters: new Map(), // Map<colId, Set<string>|null>
    // S24: ancla del rango con Shift. Sin esto, Shift+clic no tiene desde dónde extender.
    lastTouchedIdx: -1,
    // S25: vista compacta de la tabla (sólo N° y Código). El resto de la información
    // sigue disponible en la nube del renglón, para no perderla al despejar la pantalla.
    compactTable: false,
    // S25: ancho preferido del panel, elegido con el tirador. Se guarda aparte del ancho
    // aplicado para poder clamparlo al achicar la ventana sin perder la preferencia.
    drawerWidth: null,
    lastSearchMissing: [],  // códigos pegados en el buscador que no están en la tabla
    recentColors: ["#00C853", "#FF6D00", "#DC2626", "#2979FF"],
    syncQueue: { running: false, paused: false, cancelled: false, total: 0, done: 0, items: [] },
    // R23·T23f: apagado por defecto y NO se guarda en el proyecto; loadProjectData lo vuelve a apagar.
    viewReturn: null,       // R23·T23g: {idx, center, zoom, kind} la vista previa al primer movimiento causado por esa fila
    showNetworkPoles: false, // interruptor propio de «Postes de red» (mapa + tabla); ver selectNetworkPoles en table-core
    selectedIntermedios: new Set(),
    sortBy: "numero",
    sortDir: "asc",
    lastCheckedPos: -1,
    undoStack: [],
    // Opciones de visualización en mapa
    legendMode: readLegendMode(), // R21·C4: "normal" | "plegada" | "oculta"
    colorBy: "zone",        // S21: "zone" | "supervisor" | "estado" | "propio"
    hidePoles: false,       // Ocultar pines de postes para editar polígonos cómodamente
    showHulls: true,        // Polígonos D / T / F
    showSpans: true,        // Vectores de tramos MT (A->B)
    showRoute: false,       // Línea secuencial 1->2->3
    showLinks: false,       // Rayos punteados desactivados por defecto (usar tramos MT reales)
    labelMode: "cerca",     // "cerca" | "siempre" | "ninguna"
    labelContent: "numero", // S21: "numero" | "codigo" | "ssee" | "numeroCodigo"
    mtbtDetail: 0,          // 0 | 1 | 2 | 3
    highlightNetwork: false,
    backupDirHandle: null,
    backupDirPerm: "prompt"
  };

  let styleCache = new WeakMap();
  let vectorLayer = null;
  let hullLayer = null;
  let spanLayer = null;
  let routeLayer = null;
  let linkLayer = null;
  let dragBoxInteraction = null;
  let autosaveTimer = null;
  let draggingVertex = null; // { zoneId, vertexIdx, isMidpoint }

  // =========================================================================
  // 3. UTILIDADES Y HELPERS
  // =========================================================================
  const isHex = (v) => typeof v === "string" && /^#[0-9a-f]{6}$/i.test(v);

  const contrastText = (hex) => {
    if (!isHex(hex)) return "#FFFFFF";
    const r = parseInt(hex.slice(1, 3), 16);
    const g = parseInt(hex.slice(3, 5), 16);
    const b = parseInt(hex.slice(5, 7), 16);
    const lum = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
    return lum > 0.62 ? "#0F172A" : "#FFFFFF";
  };

  const hexToRgba = (hex, alpha) => {
    if (!isHex(hex)) return `rgba(71,85,105,${alpha})`;
    const r = parseInt(hex.slice(1, 3), 16);
    const g = parseInt(hex.slice(3, 5), 16);
    const b = parseInt(hex.slice(5, 7), 16);
    return `rgba(${r},${g},${b},${alpha})`;
  };

  const getPointCode = (f) => {
    const raw = String(f.get("codigo") || "Sin código").trim();
    const num = String(f.get("numero") || "");
    const pref = new RegExp("^" + num + "(?:\\s*[-–—·.:#/]\\s*|\\s+)");
    return raw.replace(pref, "").trim() || raw;
  };

  // S22: marcador interno para la casilla "(Vacías)". Ningún valor plegado real lo
  // contiene, así no puede chocar con un dato de la tabla.
  const EMPTY_FILTER_KEY = "\u0000(vacías)\u0000";

  // R8 — las funciones de tabla y color cubiertas por el arnés viven en src/table-core.js
  // (script clásico cargado antes que app.js). Se inyectan el estado y los helpers que
  // antes cerraban sobre este IIFE y se reciben las funciones listas para usar.
  const {
    getPointZoneIds, getSupId, compactSummary, getPointColor, columnValues, matchesColumnFilters, withKeyVisible,
    unionNetworkPoles, selectNetworkPoles, networkPoleRow
  } = window.__C_TABLE_CORE.createTableCore({
    state,
    isHex,
    getPointCode,
    UNASSIGNED_ZONE_COLOR,
    OPENING_COLOR,
    EMPTY_FILTER_KEY,
    LEGACY_COLOR_TO_SUP,
    HIGH_CONTRAST_PALETTE,
    DEFAULT_SUPERVISORS,
    foldText: CAT.foldText
  });

  const getLinkedOpeningsForPoste = (f) => {
    if (!f || f.get("tipo") === "APERTURA") return [];
    const directIds = new Set(Array.isArray(f.get("aperturasIds")) ? f.get("aperturasIds").map(String) : []);
    const zIds = getPointZoneIds(f);
    return state.points.filter(p => {
      if (p.get("tipo") !== "APERTURA") return false;
      if (directIds.has(String(p.get("id"))) || directIds.has(getPointCode(p))) return true;
      const apZones = Array.isArray(p.get("bloques")) ? p.get("bloques") : [];
      return zIds.some(z => apZones.includes(z));
    });
  };

  const getLinkedPostesForOpening = (apFeat) => {
    if (!apFeat || apFeat.get("tipo") !== "APERTURA") return [];
    const apId = String(apFeat.get("id"));
    const apCode = getPointCode(apFeat);
    const apZones = new Set(Array.isArray(apFeat.get("bloques")) ? apFeat.get("bloques") : []);
    return state.points.filter(p => {
      if (p.get("tipo") === "APERTURA") return false;
      const refs = Array.isArray(p.get("aperturasIds")) ? p.get("aperturasIds") : [];
      if (refs.includes(apId) || refs.includes(apCode)) return true;
      return getPointZoneIds(p).some(z => apZones.has(z));
    });
  };

  const isMultiSupActive = () => {
    if (state.multiSupervisorEnabled) return true;
    const used = new Set();
    for (const f of state.points) {
      const sid = getSupId(f);
      if (sid !== "default") used.add(sid);
      if (used.size > 1) return true;
    }
    return false;
  };

  const nextHighContrastColor = (usedColors) => {
    for (const c of HIGH_CONTRAST_PALETTE) {
      if (!usedColors.has(c.toUpperCase())) return c;
    }
    return HIGH_CONTRAST_PALETTE[usedColors.size % HIGH_CONTRAST_PALETTE.length];
  };

  // =========================================================================
  // 4. ALMACENAMIENTO LOCAL (IndexedDB: Proyectos + Catálogo GNAT Persistente)
  // =========================================================================
  const DB_NAME = "CentralityLocalV10";
  const DB_VERSION = 4;

  function openDB() {
    return new Promise((resolve, reject) => {
      const req = w.indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains("projects")) {
          db.createObjectStore("projects", { keyPath: "id" });
        }
        if (!db.objectStoreNames.contains("settings")) {
          db.createObjectStore("settings", { keyPath: "key" });
        }
        if (!db.objectStoreNames.contains("gnat_catalog")) {
          db.createObjectStore("gnat_catalog", { keyPath: "code" });
        }
        // R18: registro completo de lo que devuelve el buscador (aditivo; v3).
        if (!db.objectStoreNames.contains("gnat_objects")) {
          db.createObjectStore("gnat_objects", { keyPath: "objectId" });
        }
        // R22 / S6: historial de cambios (v4). Almacén aparte: el respaldo lo enumera solo.
        if (!db.objectStoreNames.contains("gnat_history")) {
          db.createObjectStore("gnat_history", { keyPath: "id" });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }

  // =========================================================================
  // R22 — Procedencia, regla única de sincronización e historial de cambios.
  // La política, la regla y el registro viven en módulos puros sobre window (field-policy-core,
  // reconcile-core, history-core); acá sólo se aplican a los puntos. Una regla, un dueño:
  // reconcileField (campos) y applyGnatCoordinate (coordenada) son las únicas puertas por las
  // que GNAT escribe un punto, y markFields es el único escritor de fieldMeta.
  // =========================================================================
  const EDIT_FIELDS = ["numero", "rolPT", "codigo", "sseeCode", "codigoTerreno", "estadoEjec", "tipo", "proteccionTipo", "eptTipo", "tipoEquipo", "accionPT", "observaciones"];
  const SYNC_FIELDS = ["codigo", "sseeCode", "proteccionTipo", "tipoEquipo", "eptTipo", "tipo", "geometry"];
  let historyWarned = false;

  function stripSsee(v) {
    return String(v ?? "").replace(/^SSEE\s+/i, "").trim();
  }

  // Procedencia (S1): quién fijó cada campo y cuándo. origin: user | gnat | import | app.
  // extra (R26 S6): datos que acompañan la marca, p. ej. keptGnat = el valor de GNAT que el usuario decidió no adoptar.
  function markFields(f, fields, origin, extra) {
    const at = new Date().toISOString();
    const next = { ...(f.get("fieldMeta") || {}) };
    for (const k of fields) next[k] = { origin, at, ...(extra || {}) };
    f.set("fieldMeta", next);
  }

  // S3: la regla de campo. source: "gnat" (puede actualizar y registrar discrepancia) o cualquier otro
  // origen (una carga o una inferencia sólo llena un vacío). Devuelve la discrepancia o null.
  function reconcileField(f, field, incoming, source) {
    if (FPOL.policyOf(field)?.rule !== "field") throw new Error(`reconcileField: ${field} no tiene regla "field" en la política`);
    const cmp = field === "sseeCode" ? stripSsee : (v) => v;
    const d = RECON.decideField({ current: cmp(f.get(field)), currentOrigin: f.get("fieldMeta")?.[field]?.origin || "", gnatValue: cmp(incoming) });
    const fromGnat = source === "gnat";
    if (d.action === "adopt-gnat" || (d.action === "update-gnat" && fromGnat)) {
      f.set(field, incoming);
      markFields(f, [field], source);
      return null;
    }
    if (d.action === "keep-user" && fromGnat) {
      // «Mantener el mío» (Por revisar): ese mismo valor de GNAT ya fue revisado y no vuelve a ser discrepancia.
      const kept = f.get("fieldMeta")?.[field]?.keptGnat;
      if (kept !== undefined && String(cmp(kept)).trim().toUpperCase() === String(cmp(incoming)).trim().toUpperCase()) return null;
      return { field, current: f.get(field), gnat: incoming };
    }
    return null;
  }

  // La discrepancia de campo queda en el punto (gnatMeta.fieldDiscrepancies), una por campo.
  function noteFieldDiscrepancy(f, d) {
    const gm = { ...(f.get("gnatMeta") || {}) };
    gm.fieldDiscrepancies = [...(gm.fieldDiscrepancies || []).filter((x) => x.field !== d.field), d];
    f.set("gnatMeta", gm);
  }

  // Único escritor de la geometría de un punto que viene de una decisión (con su procedencia).
  function setCoordinate(f, lonlat, origin) {
    f.setGeometry(new ol.geom.Point(ol.proj.fromLonLat(lonlat, map.getView().getProjection())));
    markFields(f, ["geometry"], origin);
  }

  // S2: <= 1 m manda GNAT; > 1 m no se mueve nada (discrepancia); confirmada por el usuario, nunca se mueve.
  function applyGnatCoordinate(f, gnatLonLat) {
    const g = f.getGeometry();
    const userLonLat = g ? ol.proj.toLonLat(g.getCoordinates(), map.getView().getProjection()) : null;
    const decision = RECON.decideCoordinate({ userLonLat, gnatLonLat, confirmed: f.get("coordConfirmed") === true });
    if (decision.action === "adopt-gnat") setCoordinate(f, gnatLonLat, "gnat");
    return decision;
  }

  function lonLatOf(f) {
    const g = f.getGeometry();
    if (!g) return "";
    const ll = ol.proj.toLonLat(g.getCoordinates(), map.getView().getProjection());
    return [Number(ll[0].toFixed(7)), Number(ll[1].toFixed(7))];
  }

  function snapPoint(f, fields) {
    const snap = {};
    for (const k of fields) {
      const v = k === "geometry" ? lonLatOf(f) : f.get(k);
      snap[k] = v === undefined || v === null ? "" : JSON.parse(JSON.stringify(v));
    }
    return snap;
  }

  // Observación automática (S6): marcada como tal, con la fecha en el formato del proyecto.
  function appendAutoObservation(f, obs) {
    const cur = Array.isArray(f.get("observaciones")) ? f.get("observaciones") : [];
    f.set("observaciones", [...cur, { text: obs.text, at: HIST.formatDate(new Date().toISOString()), auto: true }]);
  }

  // Un fallo del historial nunca rompe la edición: se registra y se avisa UNA vez por sesión.
  function warnHistoryFailure(err) {
    console.warn("historial: no se pudo guardar", err);
    if (!historyWarned) {
      historyWarned = true;
      showToast("No se pudo guardar el historial de cambios; la edición sí se aplicó.", true);
    }
  }

  // Todas las entradas de una acción, en una sola transacción.
  async function dbPutHistory(entries) {
    if (!entries.length) return;
    try {
      const db = await openDB();
      await new Promise((resolve, reject) => {
        const tx = db.transaction("gnat_history", "readwrite");
        const store = tx.objectStore("gnat_history");
        for (const e of entries) store.put(e);
        tx.oncomplete = resolve;
        tx.onerror = tx.onabort = () => reject(tx.error || new Error("transacción abortada"));
      });
    } catch (err) {
      warnHistoryFailure(err);
    }
  }

  // R26 S5 — lectura del historial: un cursor sobre la llave (id = fecha ISO en dígitos + azar, o sea orden cronológico)
  // de la más nueva a la más vieja; se detiene al juntar limit coincidencias y devuelve dónde seguir. Nunca carga el almacén entero.
  function dbQueryHistory(filter, { limit = 200, after = null } = {}) {
    return openDB().then((db) => new Promise((resolve, reject) => {
      const store = db.transaction("gnat_history", "readonly").objectStore("gnat_history");
      const entries = [];
      let lastKey = null;
      const req = store.openCursor(after === null ? null : w.IDBKeyRange.upperBound(after, true), "prev");
      req.onsuccess = () => {
        const c = req.result;
        if (!c) return resolve({ entries, lastKey, done: true });
        lastKey = c.primaryKey;
        if (REVIEW.historyMatches(c.value, filter)) {
          entries.push(c.value);
          if (entries.length >= limit) return resolve({ entries, lastKey, done: false });
        }
        c.continue();
      };
      req.onerror = () => reject(req.error);
    }));
  }

  // El motivo de una entrada ya escrita: único camino de modificación del almacén (la forma la da history-core.withReason).
  function dbSetHistoryReason(id, reason) {
    return openDB().then((db) => new Promise((resolve, reject) => {
      const tx = db.transaction("gnat_history", "readwrite");
      const store = tx.objectStore("gnat_history");
      const get = store.get(id);
      get.onsuccess = () => {
        if (get.result) store.put(HIST.withReason(get.result, reason));
      };
      tx.oncomplete = resolve;
      tx.onerror = tx.onabort = () => reject(tx.error || new Error("transacción abortada"));
    }));
  }

  // Foto de los campos antes de la acción; commit() compara, escribe el lote, marca la procedencia de lo
  // que cambió y agrega la observación automática si cambió el código. Devuelve las entradas.
  function beginHistory(feats, fields) {
    const before = [];
    try {
      for (const f of feats) before.push([f, snapPoint(f, fields)]);
    } catch (err) {
      warnHistoryFailure(err);
    }
    return {
      commit(meta) {
        const entries = [];
        try {
          const batchId = meta.batchId || HIST.batchId({ kind: "accion" });
          const at = new Date();
          for (const [f, prev] of before) {
            if (fields.includes("codigo")) {
              const obs = HIST.codeChangeObservation(prev.codigo, f.get("codigo"));
              if (obs) appendAutoObservation(f, obs);
            }
            const mine = HIST.diffToEntries({
              before: prev, after: snapPoint(f, fields), fields,
              meta: { pointId: String(f.get("id")), pointCode: getPointCode(f), origin: meta.origin, action: meta.action, batchId, at }
            });
            if (mine.length) markFields(f, mine.map((e) => e.field), meta.origin);
            entries.push(...mine);
          }
          // «Mantener el mío» no cambia ningún valor y aun así se registra: keep = [{ f, field, value }].
          for (const k of meta.keep || []) {
            entries.push(HIST.makeEntry({ pointId: String(k.f.get("id")), pointCode: getPointCode(k.f), field: k.field, before: k.value, after: k.value, origin: meta.origin, action: meta.action, batchId, at }));
          }
          void dbPutHistory(entries);
        } catch (err) {
          warnHistoryFailure(err);
        }
        return entries;
      }
    };
  }

  async function dbGetGnatCache(code) {
    try {
      const db = await openDB();
      return await new Promise((resolve) => {
        const tx = db.transaction("gnat_catalog", "readonly");
        const req = tx.objectStore("gnat_catalog").get(String(code).toUpperCase());
        req.onsuccess = () => resolve(req.result || null);
        req.onerror = () => resolve(null);
      });
    } catch (_) { return null; }
  }

  async function dbPutGnatCache(entry) {
    if (!entry?.code) return;
    try {
      const db = await openDB();
      await new Promise((resolve) => {
        const tx = db.transaction("gnat_catalog", "readwrite");
        tx.objectStore("gnat_catalog").put({ ...entry, code: String(entry.code).toUpperCase(), fetchedAt: Date.now() });
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
      });
    } catch (_) {}
  }

  // R18 — gnat_objects: un registro por objectId (put = actualiza). Un lote en UNA transacción.
  async function dbPutGnatObjects(list) {
    if (!list || !list.length) return;
    const db = await openDB();
    await new Promise((resolve, reject) => {
      const tx = db.transaction("gnat_objects", "readwrite");
      const store = tx.objectStore("gnat_objects");
      for (const o of list) store.put({ ...o, fetchedAt: Date.now() });
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error || new Error("gnat_objects abortado"));
    });
  }

  async function dbHasGnatObject(objectId) {
    try {
      const db = await openDB();
      return await new Promise((resolve) => {
        const req = db.transaction("gnat_objects", "readonly").objectStore("gnat_objects").count(IDBKeyRange.only(Number(objectId)));
        req.onsuccess = () => resolve(req.result > 0);
        req.onerror = () => resolve(false);
      });
    } catch (_) { return false; }
  }

  async function dbListGnatCache() {
    try {
      const db = await openDB();
      return await new Promise((resolve) => {
        const req = db.transaction("gnat_catalog", "readonly").objectStore("gnat_catalog").getAll();
        req.onsuccess = () => resolve(req.result || []);
        req.onerror = () => resolve([]);
      });
    } catch (_) { return []; }
  }

  // R12 — Postes de la red = lo descubierto al recorrer (state.graphNodes) + lo precargado
  // (gnat_catalog). La caché se carga a memoria al correr/terminar la precarga y al cargar
  // un proyecto; getNetworkPoles NO lee IndexedDB. Es una vista derivada: no escribe en
  // graphNodes, ni en el JSON del proyecto, ni en el contorno de D, ni en el KMZ (S3).
  const networkCache = { list: [], version: 0, loading: false, memoKey: "", memoGraph: null, memo: [] };
  async function refreshNetworkCache() {
    if (networkCache.loading) return;
    networkCache.loading = true;
    try {
      const rows = await dbListGnatCache();
      networkCache.list = rows.filter((r) => r && !r.isOpeningDevice && Array.isArray(r.lonlat))
        .map((r) => ({ code: r.code, lonlat: r.lonlat, sseeCode: "", coci3f: "" }));
      networkCache.version += 1;
    } finally { networkCache.loading = false; }
    refreshAll();
  }
  function getNetworkPoles() {
    const codes = state.points.map((p) => getPointCode(p).toUpperCase());
    const key = networkCache.version + "|" + state.graphNodes.length + "|" + codes.join(",");
    if (networkCache.memoKey !== key || networkCache.memoGraph !== state.graphNodes) {
      networkCache.memo = unionNetworkPoles(state.graphNodes, networkCache.list, codes);
      networkCache.memoKey = key;
      networkCache.memoGraph = state.graphNodes;
    }
    return networkCache.memo;
  }

  async function dbPutProject(proj) {
    const db = await openDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction("projects", "readwrite");
      tx.objectStore("projects").put(proj);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  }

  async function dbListProjects() {
    const db = await openDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction("projects", "readonly");
      const req = tx.objectStore("projects").getAll();
      req.onsuccess = () => {
        const arr = (req.result || []).sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
        resolve(arr);
      };
      req.onerror = () => reject(req.error);
    });
  }

  async function dbDeleteProject(id) {
    const db = await openDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction("projects", "readwrite");
      tx.objectStore("projects").delete(id);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  }

  async function dbSaveSetting(key, value) {
    const db = await openDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction("settings", "readwrite");
      tx.objectStore("settings").put({ key, value });
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  }

  async function dbGetSetting(key) {
    const db = await openDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction("settings", "readonly");
      const req = tx.objectStore("settings").get(key);
      req.onsuccess = () => resolve(req.result?.value ?? null);
      req.onerror = () => reject(req.error);
    });
  }

  async function restoreBackupFolderHandle() {
    try {
      const handle = await dbGetSetting("backupDirHandle");
      if (handle && typeof handle.queryPermission === "function") {
        state.backupDirHandle = handle;
        state.backupDirPerm = await handle.queryPermission({ mode: "readwrite" });
      }
    } catch (_) {}
  }

  function serializeProjectPayload() {
    const registros = state.points.map(f => {
      const [longitud, latitud] = f.getGeometry() ? ol.proj.toLonLat(f.getGeometry().getCoordinates(), map.getView().getProjection()) : [0, 0];
      const sid = getSupId(f);
      const legacySup = sid === "CC" ? "Naranjo" : sid === "TL" ? "Azul" : sid === "RD" ? "Verde" : "Sin asignar";
      return {
        id: String(f.get("id")),
        numero: Number(f.get("numero")),
        tipo: f.get("tipo") || "PUNTO",
        codigo: String(f.get("codigo") || ""),
        longitud,
        latitud,
        supervisorColor: legacySup,
        supervisorId: sid,
        bloqueId: String(f.get("bloqueId") || ""),
        bloques: Array.isArray(f.get("bloques")) ? f.get("bloques") : [],
        aperturasIds: Array.isArray(f.get("aperturasIds")) ? f.get("aperturasIds") : [],
        tipoEquipo: String(f.get("tipoEquipo") || ""),
        rolPT: String(f.get("rolPT") || ""),
        accionPT: String(f.get("accionPT") || ""),
        esRemate: Boolean(f.get("esRemate")),
        esIntermedio: Boolean(f.get("esIntermedio")),
        sseeCode: f.get("sseeCode") || "",
        codigoTerreno: String(f.get("codigoTerreno") || ""),
        estadoEjec: String(f.get("estadoEjec") || "pendiente"),
        proteccionTipo: String(f.get("proteccionTipo") || ""),
        eptTipo: String(f.get("eptTipo") || ""),
        gnatMeta: f.get("gnatMeta") || null,
        fieldMeta: f.get("fieldMeta") || {},
        coordConfirmed: f.get("coordConfirmed") === true,
        syncNote: String(f.get("syncNote") || ""),
        observaciones: Array.isArray(f.get("observaciones")) ? f.get("observaciones") : [],
        colorPersonalizado: String(f.get("colorPersonalizado") || "")
      };
    });
    return {
      version: 6,
      formato: "CentralityLocal",
      id: state.projectId,
      nombre: state.projectName,
      updatedAt: Date.now(),
      multiSupervisorEnabled: state.multiSupervisorEnabled,
      hiddenColumns: [...state.hiddenColumns],
      columnOrder: [...state.columnOrder],
      supervisors: [...state.supervisors.values()],
      statuses: [...state.statuses.values()],
      bloques: [...state.zones.values()].map(z => ({
        id: z.id,
        nombre: z.name,
        color: z.color,
        customRing: Array.isArray(z.customRing) ? z.customRing : null
      })),
      spans: state.spans,
      graphNodes: state.graphNodes,
      registros
    };
  }

  function pushUndoSnapshot(label = "Cambio") {
    try {
      const snap = serializeProjectPayload();
      state.undoStack.push({ label, snap });
      const UNDO_LIMIT = 200;
      if (state.undoStack.length > UNDO_LIMIT) {
        // El origen nunca se descarta: se tiene que poder volver hasta el principio.
        const origin = state.undoStack[0];
        state.undoStack = [origin, ...state.undoStack.slice(1 - UNDO_LIMIT)];
      }
    } catch (_) {}
  }

  function performUndo() {
    if (!state.undoStack.length) {
      showToast("No hay acciones recientes para deshacer.");
      return;
    }
    const last = state.undoStack.pop();
    loadProjectData(last.snap, { undo: true });
    showToast(`Deshecho: ${last.label}`);
  }

  function markDirty() {
    state.dirty = true;
    updateSaveIndicator("Guardando...");
    w.clearTimeout(autosaveTimer);
    autosaveTimer = w.setTimeout(() => {
      autosaveNow().catch(err => console.warn("Autosave error:", err));
    }, 450);
  }

  function backupFileName(id) {
    const safe = String(id || "").replace(/[^a-zA-Z0-9._-]+/g, "_") || "proyecto";
    return safe + ".json";
  }

  async function writeFileInDir(dirHandle, name, data) {
    const fh = await dirHandle.getFileHandle(name, { create: true });
    const writable = await fh.createWritable();
    await writable.write(data);
    await writable.close();
  }

  async function writeToBackupFolder(payload) {
    if (!state.backupDirHandle) return false;
    try {
      const perm = await state.backupDirHandle.queryPermission({ mode: "readwrite" });
      state.backupDirPerm = perm;
      if (perm !== "granted") return false;
      await writeFileInDir(state.backupDirHandle, backupFileName(state.projectId), JSON.stringify(payload, null, 2));
      return true;
    } catch (_) {
      return false;
    }
  }

  function handleAutosaveResult(result) {
    if (!result || result.ok === false) {
      updateSaveIndicator(`Error al guardar: ${result?.error || "error desconocido"}`);
      return;
    }
    updateSaveIndicator(result.label || "Guardado");
  }

  async function autosaveNow() {
    const hasAnyData = state.points.length > 0 || [...state.zones.values()].some(z => Array.isArray(z.customRing) && z.customRing.length >= 3);
    if (!hasAnyData) {
      state.dirty = false;
      updateSaveIndicator("Sin datos");
      return;
    }
    try {
      const payload = serializeProjectPayload();
      await dbPutProject({
        id: state.projectId,
        name: state.projectName,
        updatedAt: payload.updatedAt,
        pointCount: payload.registros.length,
        zoneCount: payload.bloques.length,
        payload
      });
      const backedUp = await writeToBackupFolder(payload);
      state.dirty = false;
      handleAutosaveResult({
        ok: true,
        label: backedUp ? `Guardado en ${state.backupDirHandle.name}` : "Guardado · solo navegador"
      });
    } catch (err) {
      handleAutosaveResult({ ok: false, error: err?.message || err });
    }
  }

  // =========================================================================
  // 5. MOTOR GNAT DMS (svc_wmc.php + Caché + Grafo MT A->B + Aperturas/Remates)
  // =========================================================================
  // Un código de GNAT empieza con letra. Sin esta guarda, un id interno numérico
  // (3985557) se parsea como código de poste y se muestra como tal (S12).
  const CODE_AT_START = /^([A-Z]{1,3}\d{3,12})\b/i;
  // Permite nodos de hasta 12 dígitos (ej. 467251498) y sufijos descriptivos
  const SPAN_PAIR_REGEX = /^([A-Z]{0,3}\d{3,12})\s*[-–]\s*([A-Z]{0,3}\d{3,12})\b/i;
  const COCI_3F_REGEX = /<td>\s*(\d+(?:\.\d+)?)\s*<\/td>\s*<td>\s*\d+(?:\.\d+)?\s*<\/td>\s*<td>\s*\d+(?:\.\d+)?\s*<\/td>\s*<td>\s*\d+(?:\.\d+)?\s*<\/td>/i;
  const REAL_STATE_REGEX = /<b>\s*Real:\s*<\/b>\s*([^<]+)/i;
  // Equipos de maniobra EN SERIE con línea MT (siempre cortan el grafo)
  const LINE_OPENING_REGEX = /\b(reconectador|seccionador|seccional|cuchill[ao]|interruptor|pole\s*top|bajo\s+carga|sin\s+carga|desconectador\s+(?:bajo\s+carga|sin\s+carga|tripolar|monopolar|en\s+aire|de\s+l[ií]nea|a[eé]reo)|\bddcc\b|\bdbc\b|\bdc\b|\brec\b|\brc\d*\b)/i;
  // Fusibles (pueden ser de arranque MT o de protección de transformador/SSEE)
  const FUSE_DEVICE_REGEX = /\b(desconectador\s+fusible|fusible|\bddff\b|\bdf\b)\b/i;
  const OPENING_DEVICE_REGEX = /\b(desconectador|fusible|seccionador|seccional|reconectador|cuchill[ao]|interruptor|pole\s*top|\bddff\b|\bddcc\b|\bdf\b|\bdbc\b|\bdc\b|\brec\b|\brc\d*\b)/i;
  const SSEE_CLASS_REGEX = /\b(subestaci[oó]n|ssee|transformador|\bsed\b)\b/i;
  const SSEE_BRACKET_TAG = /\[\s*F?\d{4,}\s*\]/i;
  // R17: único criterio de «aparato de apertura» (lo usan resolveCodeInGnat y la precarga).
  const isOpeningOnlyText = (t) => OPENING_DEVICE_REGEX.test(t || "") && !POLE_CLASS_REGEX.test(t || "");
  const POLE_CLASS_REGEX = /\b(postes?|soporte|apoyo|retenci[oó]n|ensamblado|estructura|torre)\b|\bc\.a\.(?!\w)/i;
  const EXCLUDE_NON_POLE_REGEX = /\b(medidor|punto de consumo|cliente|acometida|luminaria)\b/i;
  const BT_AP_SPAN_REGEX = /\b(tramo a[eé]reo ap|alumbrado|\bbt\b|baja tensi[oó]n|preensamblado\s+1x)\b/i;

  // R11 — La precarga cede ante el usuario: gnatRequest (vía del usuario) cuenta las
  // consultas en vuelo y la hora de la última; la precarga usa gnatRequestRaw, que no cuenta.
  let userGnatInflight = 0;
  let lastUserGnatAt = 0;
  async function gnatRequest(url, params, timeoutMs = 8000) {
    userGnatInflight += 1;
    lastUserGnatAt = Date.now();
    try {
      return await gnatRequestRaw(url, params, timeoutMs);
    } finally {
      userGnatInflight -= 1;
      lastUserGnatAt = Date.now();
    }
  }

  function gnatRequestRaw(url, params, timeoutMs = 8000) {
    return new Promise((resolve, reject) => {
      if (!w.Acs?.request || !w.webMap_?.getViewportParams) {
        return reject(new Error("Sesión GNAT no disponible."));
      }
      let settled = false;
      const timer = w.setTimeout(() => {
        if (!settled) { settled = true; reject(new Error("Timeout GNAT")); }
      }, timeoutMs);
      try {
        w.Acs.request({
          url,
          params,
          success: (res) => {
            if (!settled) { settled = true; w.clearTimeout(timer); resolve(res?.data ?? res); }
          },
          failure: () => {
            if (!settled) { settled = true; w.clearTimeout(timer); reject(new Error("Fallo en consulta GNAT")); }
          }
        });
      } catch (e) {
        if (!settled) { settled = true; w.clearTimeout(timer); reject(e); }
      }
    });
  }

  function buildCandidateSearchQueries(rawCode) {
    const clean = String(rawCode || "").trim().toUpperCase().replace(/^Poste\s*N?[°º]?\s*/i, "");
    if (!clean) return [];
    if (!state.autoPrefixF) return [clean];
    if (/^\d+$/.test(clean)) return ["F" + clean, clean];
    if (/^F\d+$/.test(clean)) return [clean, "F" + clean, clean.slice(1)];
    return [clean, "F" + clean];
  }

  function parseSpanPair(display, typeStr = "", descStr = "") {
    const text = String(display || "").trim();
    const m = SPAN_PAIR_REGEX.exec(text);
    if (!m) return null;
    const a = m[1].toUpperCase();
    const b = m[2].toUpperCase();
    if (a === b) return null;
    const meta = `${text} ${typeStr} ${descStr}`;
    const isBtOrAp = BT_AP_SPAN_REGEX.test(meta) && !/\bMT\b|media tensi[oó]n/i.test(meta);
    return { from: a, to: b, voltage: isBtOrAp ? "bt" : "mt", display: `${a} - ${b}`, rawDisplay: text };
  }

  async function resolveCodeInGnat(rawCode, useCache = true, preferOpening = false, opts = {}) {
    const queries = buildCandidateSearchQueries(rawCode);
    const prefProt = String(opts?.preferredProt || "").toUpperCase();
    const nearLL = Array.isArray(opts?.nearLonLat) && opts.nearLonLat.length === 2 ? opts.nearLonLat : null;
    for (const q of queries) {
      if (useCache && !nearLL && !opts?.returnAllDevices) {
        const cacheKey = opts?.preferSsee ? `SE:${q}` : preferOpening ? `OP:${prefProt || "ANY"}:${q}` : q;
        const cached = await dbGetGnatCache(cacheKey);
        if (cached && Array.isArray(cached.lonlat) && cached.lonlat.length === 2) {
          return cached;
        }
      }
    }

    const wm = w.webMap_;
    const tried = new Set();
    for (const q of queries) {
      if (!q || tried.has(q)) continue;
      tried.add(q);
      let rows = [];
      try {
        const res = await gnatRequest("svc_wmc.php", w.Ext.apply({
          action: "textual_search",
          query: q,
          page: 1,
          start: 0,
          limit: 50
        }, wm.getViewportParams()));
        rows = Array.isArray(res) ? res : (Array.isArray(res?.rows) ? res.rows : []);
      } catch (_) { rows = []; }
      if (!rows.length) continue;

      const spansFromSearch = [];
      const exactMatches = [];
      const fallbackMatches = [];
      const devicesOnCode = [];
      const qEsc = q.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      const wordRe = new RegExp(`(^|[^A-Z0-9])${qEsc}([^A-Z0-9]|$)`, "i");

      for (const r of rows) {
        const disp = String(r?.display || "").trim();
        const span = parseSpanPair(disp);
        if (span && (span.from === q || span.to === q)) {
          spansFromSearch.push({ ...span, id: Number(r.surrogate_in_map_id || r.object_id) });
          continue;
        }
        if (EXCLUDE_NON_POLE_REGEX.test(disp)) continue;
        const m = CODE_AT_START.exec(disp);
        const token = m ? m[1].toUpperCase() : "";
        const isExactStart = token === q;
        const isWordHit = !isExactStart && wordRe.test(disp);
        if (!isExactStart && !isWordHit) continue;

        if (OPENING_DEVICE_REGEX.test(disp)) {
          devicesOnCode.push({
            objectId: Number(r.object_id),
            surrogateId: Number(r.surrogate_in_map_id || r.object_id),
            display: disp
          });
        }
        if (isExactStart) exactMatches.push(r);
        else fallbackMatches.push(r);
      }

      const candidates = exactMatches.length ? exactMatches : fallbackMatches;
      if (!candidates.length) continue;

      const openingCands = candidates.filter(c => isOpeningOnlyText(c.display));
      // Si es APERTURA (o se pidió desambiguar) y existen varios equipos con el mismo código (ej. FAL4310: DBC + RC + DF),
      // consultar sus geometrías en 1 solo lote para elegir por tipo declarado o por cercanía al clic/coordenada.
      if ((preferOpening || opts?.returnAllDevices) && openingCands.length > 1) {
        const idPairs = openingCands.map(c => ({ cand: c, id: Number(c.surrogate_in_map_id || c.object_id) })).filter(x => Number.isFinite(x.id) && x.id > 0);
        const resolvedDevs = [];
        for (const item of idPairs.slice(0, 6)) {
          try {
            const geo = await gnatRequest("svc_wmc.php", w.Ext.apply({
              action: "get_objects_geojson",
              object_ids: w.Ext.encode([item.id])
            }, wm.getViewportParams()));
            const feat = Array.isArray(geo?.features) ? geo.features[0] : (geo?.geometry ? geo : null);
            const pt = extractPointFromGeoJsonFeature(feat);
            if (!pt) continue;
            const disp = String(item.cand.display || q);
            resolvedDevs.push({
              code: q,
              lonlat: pt,
              display: disp,
              protId: mapProtectionFromText(disp),
              objectId: Number(item.cand.object_id),
              surrogateId: item.id,
              isOpeningDevice: true,
              isSsee: SSEE_CLASS_REGEX.test(disp),
              devices: devicesOnCode,
              spans: spansFromSearch
            });
          } catch (_) {}
        }

        if (resolvedDevs.length) {
          const lockedId = Number(opts?.lockedDeviceId || 0);
          let picked = lockedId ? (resolvedDevs.find(d => d.surrogateId === lockedId || d.objectId === lockedId) || null) : null;
          if (!picked && prefProt) {
            picked = resolvedDevs.find(d => d.protId === prefProt) || null;
          }
          if (!picked && nearLL) {
            const byDist = [...resolvedDevs].sort((a, b) => haversineMeters(nearLL, a.lonlat) - haversineMeters(nearLL, b.lonlat));
            picked = byDist[0];
          }
          if (!picked) picked = resolvedDevs[0];
          picked.allDevices = resolvedDevs;
          return picked;
        }
      }

      // Si es APERTURA, priorizar el equipo que calce con prefProt o cualquier equipo de maniobra; si no, Poste/SSEE
      candidates.sort((a, b) => {
        const score = (d) => {
          if (preferOpening) {
            if (prefProt && mapProtectionFromText(d) === prefProt) return 6;
            return OPENING_DEVICE_REGEX.test(d) && !POLE_CLASS_REGEX.test(d) ? 4 : POLE_CLASS_REGEX.test(d) ? 2 : SSEE_CLASS_REGEX.test(d) ? 1 : 0;
          }
          if (opts?.preferSsee) {
            return SSEE_CLASS_REGEX.test(d) ? 5 : OPENING_DEVICE_REGEX.test(d) ? 2 : POLE_CLASS_REGEX.test(d) ? 1 : 0;
          }
          return POLE_CLASS_REGEX.test(d) ? 3 : SSEE_CLASS_REGEX.test(d) ? 2 : OPENING_DEVICE_REGEX.test(d) ? 1 : 0;
        };
        return score(b.display || "") - score(a.display || "");
      });

      const resolvedEntries = [];
      for (const cand of candidates) {
        if (resolvedEntries.length >= 4) break;
        const idsToTry = [...new Set([Number(cand.surrogate_in_map_id), Number(cand.object_id)].filter(n => Number.isFinite(n) && n > 0))];
        for (const id of idsToTry) {
          try {
            const geo = await gnatRequest("svc_wmc.php", w.Ext.apply({
              action: "get_objects_geojson",
              object_ids: w.Ext.encode([id])
            }, wm.getViewportParams()));
            const feat = Array.isArray(geo?.features) ? geo.features[0] : (geo?.geometry ? geo : null);
            const pt = extractPointFromGeoJsonFeature(feat);
            if (pt && Number.isFinite(pt[0]) && Number.isFinite(pt[1])) {
              const entry = {
                code: opts?.preferSsee ? `SE:${q}` : preferOpening ? `OP:${prefProt || "ANY"}:${q}` : q,
                rawCode: q,
                lonlat: pt,
                extraCoords: [],
                display: String(cand.display || q),
                protId: mapProtectionFromText(cand.display || ""),
                objectId: Number(cand.object_id),
                surrogateId: Number(cand.surrogate_in_map_id || id),
                isOpeningDevice: isOpeningOnlyText(cand.display),
                isSsee: SSEE_CLASS_REGEX.test(cand.display),
                devices: devicesOnCode,
                spans: spansFromSearch
              };
              await dbPutGnatCache(entry);
              entry.code = q;
              resolvedEntries.push(entry);
              break;
            }
          } catch (_) {}
        }
      }
      if (resolvedEntries.length) {
        // Un mismo código identifica VARIOS objetos. Se elige el más cercano al punto
        // que se está editando, no el primero que devuelve la búsqueda: una S/E con el
        // mismo código a 2 km no le gana a la que está al lado del poste (S8/S13).
        if (nearLL && resolvedEntries.length > 1) {
          resolvedEntries.sort((a, b) => haversineMeters(nearLL, a.lonlat) - haversineMeters(nearLL, b.lonlat));
        }
        return resolvedEntries[0];
      }
    }
    return null;
  }

  async function fetchSpanGeometriesBatch(spanIds) {
    const out = new Map();
    const ids = [...new Set(spanIds.map(Number).filter(n => Number.isFinite(n) && n > 0))];
    if (!ids.length) return out;
    const wm = w.webMap_;
    // Consultar en lotes de hasta 60 IDs por request (~0.6s por lote)
    for (let i = 0; i < ids.length; i += 60) {
      const chunk = ids.slice(i, i + 60);
      try {
        const geo = await gnatRequest("svc_wmc.php", w.Ext.apply({
          action: "get_objects_geojson",
          object_ids: w.Ext.encode(chunk)
        }, wm.getViewportParams()), 12000);
        const feats = Array.isArray(geo?.features) ? geo.features : (geo?.geometry ? [geo] : []);
        for (let fi = 0; fi < feats.length; fi++) {
          const ft = feats[fi];
          const g = ft?.geometry;
          let line = null;
          if (g?.type === "LineString" && Array.isArray(g.coordinates) && g.coordinates.length >= 2) {
            line = g.coordinates.map(c => [Number(c[0]), Number(c[1])]);
          } else if (g?.type === "MultiLineString" && Array.isArray(g.coordinates) && g.coordinates[0]?.length >= 2) {
            line = g.coordinates[0].map(c => [Number(c[0]), Number(c[1])]);
          }
          if (!line) continue;
          const fid = Number(ft.id || ft.properties?.object_id || ft.properties?.surrogate_in_map_id || chunk[fi] || 0);
          if (fid > 0) {
            out.set(fid, { coords: line, start: line[0], end: line[line.length - 1] });
          }
        }
      } catch (_) {}
    }
    return out;
  }

  // Descubre tramos MT, SSEE, COCI_3F y aparatos de línea en una punta de cable (1 request + caché IndexedDB v5)
  async function inspectPoleNeighborhoodInGnat(code, lonlat, extraCoords = [], useCache = true) {
    const cacheKey = `v8:${Number(lonlat[0]).toFixed(5)},${Number(lonlat[1]).toFixed(5)}`;
    if (useCache) {
      const cached = await dbGetGnatCache(cacheKey);
      if (cached && Array.isArray(cached.spans)) return cached;
    }

    const wm = w.webMap_;
    const spans = [];
    const lineDevices = [];
    const sseeList = [];
    let detectedPoleCode = "";
    let coci3f = null;
    const normCode = String(code || "").trim().toUpperCase();

    const probePoints = [lonlat, ...(Array.isArray(extraCoords) ? extraCoords.slice(0, 1) : [])];
    const queryPoint = async (pt, upp) => {
      try {
        const params = w.Ext.apply({
          action: "get_objects_info_for_point",
          lonlat: w.Ext.encode({ lon: Number(pt[0]), lat: Number(pt[1]) })
        }, wm.getViewportParams());
        params.scale = 250;
        params.units_per_pixel = upp;
        const res = await gnatRequest("svc_wmc.php", params);
        return Array.isArray(res) ? res : [];
      } catch (_) { return []; }
    };

    let allItems = [];
    for (const pt of probePoints) {
      const res = await queryPoint(pt, 3.2);
      allItems.push(...res);
    }

    const parseItems = (items) => {
      let hasSseeHere = sseeList.length > 0;
      for (const it of items) {
        const disp = String(it.display || "").trim();
        const desc = String(it.description || "");
        const fullText = `${disp} ${it.type || ""} ${desc}`;
        if (coci3f === null) {
          const cm = COCI_3F_REGEX.exec(desc);
          if (cm) coci3f = Number(cm[1]);
        }
        if (SSEE_CLASS_REGEX.test(fullText)) {
          hasSseeHere = true;
          const sm = CODE_AT_START.exec(disp);
          const sseeCode = sm ? sm[1].toUpperCase() : disp;
          if (sseeCode && !sseeList.includes(sseeCode)) sseeList.push(sseeCode);
        }
        if (POLE_CLASS_REGEX.test(fullText) && !EXCLUDE_NON_POLE_REGEX.test(fullText)) {
          const pm = CODE_AT_START.exec(disp);
          if (pm) {
            const candCode = pm[1].toUpperCase();
            // Priorizar siempre códigos alfanuméricos de poste (ej. FAB7640, F688926) sobre IDs numéricos puros
            const candHasAlpha = /^[A-Z]/.test(candCode);
            const curHasAlpha = /^[A-Z]/.test(detectedPoleCode);
            if (!detectedPoleCode || (candHasAlpha && !curHasAlpha)) {
              detectedPoleCode = candCode;
            }
          }
        }
      }

      for (const it of items) {
        const disp = String(it.display || "").trim();
        const desc = String(it.description || "");
        const fullText = `${disp} ${it.type || ""} ${desc}`;
        const sp = parseSpanPair(disp, it.type, desc);
        if (sp && sp.voltage === "mt") {
          if (!spans.some(x => x.display === sp.display)) {
            spans.push({ ...sp, id: Number(it.id) });
          }
          continue;
        }
        const isLineOp = LINE_OPENING_REGEX.test(fullText);
        const isFuse = FUSE_DEVICE_REGEX.test(fullText);
        const isTrafoFuse = isFuse && (SSEE_BRACKET_TAG.test(disp) || hasSseeHere);
        if (isLineOp || (isFuse && !isTrafoFuse)) {
          const m = CODE_AT_START.exec(disp);
          const devCode = m ? m[1].toUpperCase() : (normCode || detectedPoleCode);
          const realM = REAL_STATE_REGEX.exec(desc);
          if (!lineDevices.some(d => d.id === Number(it.id))) {
            lineDevices.push({
              id: Number(it.id),
              code: devCode,
              type: String(it.type || "Equipo de apertura MT"),
              display: disp || devCode,
              isLineSeries: isLineOp,
              realState: realM ? realM[1].trim() : ""
            });
          }
        }
      }
    };

    parseItems(allItems);
    const hasFuseOrSseeHere = sseeList.length > 0 || allItems.some(it => FUSE_DEVICE_REGEX.test(`${it.display || ""} ${it.type || ""}`));
    const hasAlphaPole = /^[A-Z]/.test(detectedPoleCode);
    if (spans.length <= 1 || !hasAlphaPole || (hasFuseOrSseeHere && spans.length < 3)) {
      const wider = await queryPoint(lonlat, 7.0);
      parseItems(wider);
    }
    const result = { code: cacheKey, spans, devices: lineDevices, sseeList, detectedPoleCode, coci3f };
    if (useCache && (spans.length > 0 || detectedPoleCode || lineDevices.length > 0)) {
      await dbPutGnatCache(result);
    }
    return result;
  }

  // =========================================================================
  // 6. SHELL DOM AISLADO (SHADOW DOM) + ESTILOS DESIGN SYSTEM
  // =========================================================================
  const host = doc.createElement("div");
  host.id = "centrality-v10-host";
  host.style.cssText = "position:fixed;inset:0;pointer-events:none;z-index:2147483646;";
  doc.body.appendChild(host);
  const shadow = host.attachShadow({ mode: "open" });

  const styleEl = doc.createElement("style");
  styleEl.textContent = window.__C_STYLES || "";
  shadow.appendChild(styleEl);

  const root = doc.createElement("div");
  shadow.appendChild(root);

  const el = (tag, cls, text, parent = root) => {
    const node = doc.createElement(tag);
    if (cls) node.className = cls;
    if (text !== undefined && text !== null) node.textContent = text;
    if (parent) parent.appendChild(node);
    return node;
  };

  // =========================================================================
  // 7. CONSTRUCCIÓN DE LA INTERFAZ (3 ZONAS)
  // =========================================================================
  // R25·S8 — la barra superior en tres capas, de izquierda a derecha: globales (Archivo, nombre del proyecto,
  // guardado) · contexto (Vista, Análisis MT) · ventana (Tabla, Vista tabla, Por revisar, y tras un separador
  // minimizar y cerrar). Nunca baja a dos filas: bajo TOPBAR_COMPACT_WIDTH, o cuando el ancho disponible no
  // alcanza (fitTopbar), los rótulos pasan a íconos; todo botón lleva title y aria-label para eso.
  const topbar = el("header", "topbar");
  const tbGlobal = el("div", "tb-global topbar-layer", null, topbar);
  el("div", "tb-sep", null, topbar);
  const tbContext = el("div", "tb-context topbar-layer", null, topbar);
  const tbWindow = el("div", "tb-window topbar-layer", null, topbar);

  const btnArchivo = el("button", "btn-outline", "", tbGlobal);
  setBtn(btnArchivo, "folder", "Archivo", 14, true);
  labelBtn(btnArchivo, "Archivo: proyectos, importar tabla Excel/KMZ/CSV, exportar y carpeta de respaldo");

  const projNameInput = el("input", "proj-name", null, tbGlobal);
  projNameInput.type = "text";
  projNameInput.value = state.projectName;
  projNameInput.title = "Nombre del proyecto (clic para renombrar)";
  projNameInput.setAttribute("aria-label", "Nombre del proyecto");
  projNameInput.addEventListener("change", () => {
    state.projectName = projNameInput.value.trim() || "Proyecto sin título";
    projNameInput.value = state.projectName;
    markDirty();
  });

  const saveBadge = el("span", "save-badge", "", tbGlobal);
  saveBadge.innerHTML = '<span class="save-dot"></span><span>Sin datos</span>';
  saveBadge.title = "Autoguardado: solo en este navegador (IndexedDB); no se escribe ningun archivo en disco.";
  saveBadge.onclick = () => autosaveNow();

  const btnVista = el("button", "btn-outline", "", tbContext);
  setBtn(btnVista, "eye", "Vista", 14, true);
  labelBtn(btnVista, "Vista: capas visuales, pines de postes (H), etiquetas, polígonos de zona y detalle WMTS (+1/+2/+3)");

  const btnAnalysisMt = el("button", "btn-outline", "", tbContext);
  setBtn(btnAnalysisMt, "zap", "Análisis MT", 14, true);
  labelBtn(btnAnalysisMt, "Análisis MT: analizar la red MT, sincronizar con GNAT o limpiar tramos");

  const toggleHidePoles = () => {
    state.hidePoles = !state.hidePoles;
    rebuildOverlayLayers();
    showToast(state.hidePoles ? "Pines de postes ocultos (pulsa H para mostrar)." : "Pines de postes visibles.");
  };

  const btnFitAll = el("button", "btn-outline icon-btn", "", tbWindow);
  setBtn(btnFitAll, "maximize", "", 14);
  btnFitAll.title = "Encuadrar elementos visibles";
  btnFitAll.setAttribute("aria-label", "Encuadrar elementos visibles");
  btnFitAll.onclick = () => {
    const vis = getFilteredPoints().map(f => state.points.indexOf(f));
    if (vis.length) fitPoints(vis);
  };

  const btnToggleDrawer = el("button", "active-pill", "", tbWindow);
  setBtn(btnToggleDrawer, "table", "Tabla", 14);
  labelBtn(btnToggleDrawer, "Tabla: mostrar u ocultar el panel lateral");
  // R24/R26: vista grande sobre los mismos datos (se edita sólo por applyTableEdits); el atajo es V.
  const btnTableView = el("button", "btn-outline", "", tbWindow);
  setBtn(btnTableView, "maximize", "Vista tabla", 14);
  labelBtn(btnTableView, "Vista tabla (V): los puntos del proyecto en una grilla grande, editable (celdas sin candado)");
  btnTableView.setAttribute("aria-pressed", "false");
  // R26 S6: lista de discrepancias con GNAT que esperan decisión; el contador se mantiene en renderTable.
  const btnReview = el("button", "btn-outline", "", tbWindow);
  setReviewBtn(0);
  el("div", "tb-sep", null, tbWindow);
  const btnCollapse = el("button", "btn-outline icon-btn", "", tbWindow);
  setBtn(btnCollapse, "minus", "", 14);
  labelBtn(btnCollapse, "Minimizar panel");
  const btnClose = el("button", "btn-outline icon-btn", "", tbWindow);
  setBtn(btnClose, "x", "", 14);
  labelBtn(btnClose, "Cerrar Centrality Local");

  // «Por revisar (n)»: el rótulo se oculta con los íconos, el contador (insignia) no.
  function setReviewBtn(n) {
    btnReview.innerHTML = iconHtml("alert", 14) + '<span>Por revisar</span> <span class="rev-badge">(' + n + ")</span>";
    labelBtn(btnReview, `Por revisar (${n}): discrepancias de coordenada y de campos entre tus datos y GNAT`);
  }
  const TOPBAR_COMPACT_WIDTH = 1100;
  // Se achica de a poco hasta que entre en una fila: 1 = sin rótulos en la capa de ventana; 2 (tb-compact) = todo a íconos;
  // 3 = además el nombre del proyecto se acorta. Bajo TOPBAR_COMPACT_WIDTH se parte directo del nivel 2.
  function fitTopbar() {
    for (let level = w.innerWidth < TOPBAR_COMPACT_WIDTH ? 2 : 0; level <= 3; level += 1) {
      topbar.dataset.fit = String(level);
      topbar.classList.toggle("tb-compact", level >= 2);
      if (topbar.scrollWidth <= topbar.clientWidth + 1) break;
    }
  }

  // DOCK INFERIOR
  const dock = el("div", "dock");
  const btnModeNav = el("button", "active", "", dock);
  setBtn(btnModeNav, "cursor", "Navegar", 13);
  const btnModeBox = el("button", "", "", dock);
  setBtn(btnModeBox, "boxSelect", "Área", 13);
  const btnModeAdd = el("button", "", "", dock);
  setBtn(btnModeAdd, "plus", "Agregar", 13);
  const btnModePoly = el("button", "", "", dock);
  setBtn(btnModePoly, "polygon", "Polígono", 13);
  btnModePoly.title = "Arrastrar vértices de polígonos D/T/F (oculta o ignora pines de postes al arrastrar)";

  // CAJÓN LATERAL
  const drawer = el("aside", "drawer");
  const drawerHead = el("div", "drawer-head", null, drawer);
  const searchRow = el("div", "search-row", null, drawerHead);

  const searchBox = el("div", "search-box", null, searchRow);
  const sIco = el("span", "", "", searchBox); sIco.innerHTML = iconHtml("search", 14); sIco.style.color = "#64748B";
  const searchInput = el("input", "", null, searchBox);
  searchInput.type = "search";
  searchInput.placeholder = "Filtrar, pegar columna Excel o Enter (GNAT)...";
  searchInput.title = "Filtra por código GNAT o terreno, pega varios códigos desde Excel, o presiona Enter para buscar en GNAT";
  searchInput.addEventListener("paste", (ev) => {
    const txt = ev.clipboardData?.getData("text") || "";
    if (/[\r\n\t]/.test(txt)) {
      ev.preventDefault();
      const cleaned = txt.split(/[\r\n\t]+/).map(s => s.trim()).filter(Boolean).join(" ");
      searchInput.value = cleaned;
      state.search = cleaned;
      refreshAll();
    }
  });

  const btnPinF = el("button", "pin-f on", "F", searchRow);
  btnPinF.title = "Autocompletar prefijo 'F' (Frontel) en búsquedas de postes (activo)";
  btnPinF.onclick = () => {
    state.autoPrefixF = !state.autoPrefixF;
    btnPinF.classList.toggle("on", state.autoPrefixF);
    showToast(state.autoPrefixF ? "Prefijo automático 'F' (Frontel) activado." : "Prefijo automático 'F' desactivado.");
  };

  const stepper = el("div", "stepper", null, searchRow);
  const btnPrev = el("button", "", "◀", stepper);
  const stepLabel = el("span", "", "0/0", stepper);
  const btnNext = el("button", "", "▶", stepper);
  labelBtn(btnPrev, "Punto anterior");
  labelBtn(btnNext, "Punto siguiente");
  // R21·C2 — la vista compacta (N° y Código) se activa desde un control visible; antes sólo
  // se alcanzaba con un doble clic sobre una esquina que nadie veía.
  const btnCompact = el("button", "icon-btn", "", searchRow);
  btnCompact.innerHTML = iconHtml("table", 14);
  labelBtn(btnCompact, "Vista compacta (N° y Código)");
  btnCompact.setAttribute("aria-pressed", "false");
  // R25·S6 — «Columnas» es un ícono del encabezado de la tabla, no una píldora de filtro.
  const btnColumns = el("button", "icon-btn", "", searchRow);
  setBtn(btnColumns, "columns", "", 14);
  labelBtn(btnColumns, "Columnas: mostrar u ocultar columnas de la tabla");
  btnColumns.onclick = () => { openColumnsVisibilityPopover(btnColumns); };

  const searchMissingNote = el("div", "search-missing-note hidden", null, drawerHead);
  const filterBar = el("div", "filter-bar", null, drawerHead);
  let catalogOpen = false;
  const catalogBlock = el("div", "catalog-block hidden", null, drawer);
  // La esquina flota sobre el extremo izquierdo de la barra de desplazamiento horizontal, que
  // arranca después de ella (margen del track en styles.js): un contenedor propio la ancla a la tabla.
  const tableHost = el("div", "table-host", null, drawer);
  const tableWrap = el("div", "table-wrap", null, tableHost);
  tableWrap.tabIndex = 0;
  // S25: la tabla se estira con la pestaña de la esquina, como cualquier ventana. El
  // tirador es un elemento propio y no el `resize` nativo porque además hay que
  // distinguir un doble clic (vista compacta) de un arrastre (redimensionar).
  // S25: el panel está anclado a la derecha (`position: fixed; right: 10px`), así que
  // ensanchar es sumar ancho y crece hacia la izquierda: nunca se sale de la pantalla.
  // El tirador es propio y no el `resize` nativo porque la manija nativa sólo crece hacia
  // la derecha y se dibuja al final del contenido desplazable, así que se iba con el
  // scroll en vez de quedarse quieta en la esquina.
  const tableGrip = el("div", "table-grip", null, tableHost);
  tableGrip.title = "Arrastrar para ensanchar · doble clic: vista compacta";
  // R21·C2 — ancho del panel: una función, un dueño (table-core). `dragged` es el ancho que
  // el humano está arrastrando; sin él, en normal es el nominal y en compacta el fijo.
  const panelWidthPx = (dragged) => drawerWidthFor({
    compact: state.compactTable,
    compactWidth: compactPanelWidth(),
    draggedWidth: dragged,
    viewportWidth: w.innerWidth,
    nominal: PANEL_WIDTH
  }) + "px";
  tableGrip.onpointerdown = (ev) => {
    ev.preventDefault();
    const startX = ev.clientX;
    const startW = drawer.getBoundingClientRect().width;
    const move = (e2) => {
      // Arrastrar a la izquierda suma ancho; el borde derecho no se mueve.
      drawer.style.width = panelWidthPx(startW + (startX - e2.clientX));
    };
    const up = () => {
      doc.removeEventListener("pointermove", move);
      doc.removeEventListener("pointerup", up);
      // Se guarda el ancho efectivamente elegido, no el clampeado: si la ventana está
      // chica el panel se achica en pantalla pero la preferencia queda intacta.
      state.drawerWidth = drawer.getBoundingClientRect().width;
      markDirty();
    };
    doc.addEventListener("pointermove", move);
    doc.addEventListener("pointerup", up);
  };
  // S25: al achicar la ventana el panel se clampa al viewport, pero el ancho preferido no
  // se pierde: al volver a agrandar recupera el tamaño que el humano eligió.
  const applyDrawerWidth = () => {
    drawer.style.width = panelWidthPx(state.drawerWidth);
  };
  applyDrawerWidth();
  w.addEventListener("resize", applyDrawerWidth);

  // Cambiar de vista siempre parte del ancho de esa vista: compacta = fijo, normal = nominal.
  // Lo arrastrado antes se descarta, así volver a normal no deja el último ancho.
  const setCompactTable = (on) => {
    state.compactTable = on;
    state.drawerWidth = null;
    btnCompact.classList.toggle("active-pill", on);
    btnCompact.setAttribute("aria-pressed", String(on));
    applyDrawerWidth();
    refreshAll();
    showToast(on ? "Vista compacta: N° y Código" : "Vista completa");
  };
  btnCompact.onclick = () => setCompactTable(!state.compactTable);
  // R23·T23a: doble clic sobre la esquina = alternar la vista compacta (la función rápida de siempre).
  tableGrip.ondblclick = (ev) => {
    ev.preventDefault();
    ev.stopPropagation();
    setCompactTable(!state.compactTable);
  };
  const table = el("table", "", null, tableWrap);
  const colgroup = el("colgroup", "", null, table);
  const thead = el("thead", "", null, table);
  const tbody = el("tbody", "", null, table);
  const ctxBar = el("div", "ctx-bar hidden", null, drawer);

  const modeBanner = el("div", "mode-banner hidden");
  const modeBannerText = el("span", "", "", modeBanner);
  const modeBannerAction = el("button", "", "Terminar (Esc)", modeBanner);
  modeBannerAction.style.cssText = "background:rgba(255,255,255,0.22);color:#fff;padding:3px 9px;font-size:11px;";

  const toastEl = el("div", "toast");
  legend = el("div", "legend hidden");
  const modalBackdrop = el("div", "modal-backdrop hidden");
  const fab = el("button", "fab hidden", "☰");
  labelBtn(fab, "Mostrar el panel");

  const hiddenFileInput = el("input", "", null, root);
  hiddenFileInput.type = "file";
  hiddenFileInput.accept = ".kmz,.kml,.json,.csv";
  hiddenFileInput.style.display = "none";

  function updateSaveIndicator(txt) {
    const clean = String(txt || "").replace(/^✓\s*/, "");
    saveBadge.innerHTML = `<span class="save-dot"></span><span>${clean}</span>`;
    saveBadge.classList.toggle("dirty", state.dirty);
    // Que se vea DONDE guarda, no solo que guardo.
    const destino = state.backupDirHandle
      ? `carpeta "${state.backupDirHandle.name}" (${backupFileName(state.projectId)}) y en este navegador`
      : "solo en este navegador (IndexedDB); no se escribe ningun archivo en disco";
    saveBadge.title = `Autoguardado: ${destino}. Clic para guardar ahora.`;
  }

  let toastTimer = null;
  function showToast(msg, isError = false, action = null) {
    toastEl.textContent = msg;
    toastEl.className = "toast show" + (isError ? " err" : "");
    if (action) {
      // R25·S3 — el aviso puede ofrecer una acción (hoy «Deshacer»); pulsarla la corre una vez y cierra el aviso.
      const bAct = el("button", "toast-action", action.label, toastEl);
      bAct.type = "button";
      bAct.onclick = () => { w.clearTimeout(toastTimer); toastEl.classList.remove("show"); action.run(); };
    }
    w.clearTimeout(toastTimer);
    toastTimer = w.setTimeout(() => toastEl.classList.remove("show"), action ? 7000 : 3600);
  }

  // ===== R27 capas: una sola pila =====
  // Popover, menú, ventana, Vista tabla y formularios flotantes son CAPAS de una sola pila (la última es la superior).
  // Todo se abre con openLayer y se cierra con closeLayer / closeTopLayer / closeAllLayers. Esc y el clic afuera (al final
  // del archivo, un solo listener cada uno) hablan únicamente con estas funciones: ninguna capa trae su propio Escape,
  // su propio clic afuera ni un stopPropagation de mousedown que lo esconda.
  //   { kind, contains(path), anchor, key, transient, guard, close }
  //   kind: "popover" | "modal" | "table" | "form" · contains(path): el camino del evento cae dentro de la capa
  //   anchor: el disparador (su propio clic hace el toggle, por eso no cuenta como «afuera»), sólo si el llamador lo da
  //   transient: el clic afuera la cierra · guard(): texto si no se puede cerrar ahora (U16) o "" si se puede
  const layers = [];
  const layerTop = () => layers[layers.length - 1] || null;
  const layerOf = (kind) => layers.find((l) => l.kind === kind) || null;
  function openLayer(layer) {
    layers.push(layer);
    return layer;
  }
  function closeLayer(layer) {
    const i = layers.indexOf(layer);
    if (i < 0) return false;
    layers.splice(i, 1);
    layer.close();
    return true;
  }
  // Cierra la capa superior. Devuelve true si había una (aunque su guardia la deje abierta): el evento ya tuvo dueño.
  function closeTopLayer() {
    const top = layerTop();
    if (!top) return false;
    const why = top.guard ? top.guard() : "";
    if (why) showToast(why);
    else closeLayer(top);
    return true;
  }
  function closeAllLayers(kind) {
    for (const l of [...layers]) if (!kind || l.kind === kind) closeLayer(l);
  }
  function layerHasEventPath(layer, path) {
    return layer.contains(path) || (Boolean(layer.anchor) && path.includes(layer.anchor));
  }
  const closePopover = () => closeAllLayers("popover");
  function syncLayoutToMapViewport() {
    if (!viewportEl) return;
    const rect = viewportEl.getBoundingClientRect();
    if (!rect || rect.width < 120 || rect.height < 120) return;
    const pad = 8;
    const leftPx = Math.max(pad, Math.round(rect.left) + pad);
    const rightGap = Math.max(pad, Math.round(w.innerWidth - rect.right) + pad);
    const topPx = Math.max(pad, Math.round(rect.top) + pad);
    // Detectar el buscador nativo de GNAT arriba a la derecha para no superponerlo nunca
    let gnatSearchLeft = rect.right - 295;
    try {
      const searchInputs = w.document.querySelectorAll('input[placeholder*="Buscar" i], input[placeholder*="Search" i]');
      for (const inp of searchInputs) {
        const sr = inp.getBoundingClientRect();
        if (sr && sr.width > 80 && sr.top >= rect.top - 10 && sr.top <= rect.top + 80 && sr.left > rect.left + 200) {
          // Subir al contenedor redondeado del buscador si existe
          const box = inp.closest('.x-form-trigger-wrap, .x-field, .x-box-inner') || inp;
          const br = box.getBoundingClientRect();
          gnatSearchLeft = Math.min(gnatSearchLeft, Math.round((br?.left || sr.left) - 14));
        }
      }
    } catch (_) {}
    const maxBarW = Math.max(280, Math.round(gnatSearchLeft - leftPx));

    // El desplegable del buscador nativo (ExtJS) crece hacia abajo y quedaba
    // tapado por el panel. Si está abierto, el panel arranca debajo suyo: se
    // desplaza y se achica, en vez de esconder los resultados de GNAT.
    let gnatDropBottom = 0;
    try {
      for (const bl of w.document.querySelectorAll('.x-boundlist')) {
        const br = bl.getBoundingClientRect();
        if (br.height > 40 && br.width > 120 && br.top < rect.top + 320 && br.right > rect.left + 200) {
          gnatDropBottom = Math.max(gnatDropBottom, Math.round(br.bottom));
        }
      }
    } catch (_) {}

    topbar.style.left = `${leftPx}px`;
    topbar.style.width = "auto";
    topbar.style.maxWidth = `${maxBarW}px`;
    topbar.style.top = `${topPx}px`;
    fitTopbar();

    drawer.style.top = `${Math.max(topPx + 46, gnatDropBottom > 0 ? gnatDropBottom + 8 : 0)}px`;
    drawer.style.right = `${rightGap}px`;
    drawer.style.bottom = `${Math.max(12, Math.round(w.innerHeight - rect.bottom) + 12)}px`;

    const drawerW = (state.drawerOpen && !state.collapsed) ? PANEL_FOOTPRINT : 0;
    const freeLeft = rect.left + pad;
    const freeRight = Math.max(freeLeft + 260, rect.right - drawerW - pad);
    const centerX = Math.round((freeLeft + freeRight) / 2);
    dock.style.left = `${centerX}px`;
    dock.style.bottom = `${Math.max(14, Math.round(w.innerHeight - rect.bottom) + 14)}px`;
    modeBanner.style.left = `${centerX}px`;
    modeBanner.style.top = `${topPx + 46}px`;
    toastEl.style.left = `${centerX}px`;
    // La leyenda va abajo a la izquierda del mapa, sobre la escala (≈ 34 px), lejos de la
    // barra de herramientas (arriba) y del buscador de GNAT (arriba a la derecha).
    legend.style.left = `${Math.max(12, Math.round(rect.left) + 12)}px`;
    legend.style.bottom = `${Math.max(44, Math.round(w.innerHeight - rect.bottom) + 44)}px`;
    layoutTableView({ left: freeLeft, right: freeRight, top: rect.top, bottom: rect.bottom }); // R24
  }

  try {
    const ro = new w.ResizeObserver(() => syncLayoutToMapViewport());
    if (viewportEl) ro.observe(viewportEl);
    ro.observe(doc.body);
    map.on?.("change:size", syncLayoutToMapViewport);
  } catch (_) {}
  w.addEventListener("resize", syncLayoutToMapViewport);
  w.setInterval(syncLayoutToMapViewport, 900);
  w.setTimeout(syncLayoutToMapViewport, 80);

  // =========================================================================
  // 8. CAPAS OPENLAYERS: PUNTOS, VECTORES MT (A->B), POLÍGONOS EDITABLES D/T/F
  // =========================================================================
  function getFilteredPoints() { return filterRows(state.points, true); }

  // Un solo pipeline de búsqueda + filtros de columna para filas de la tabla y postes de red.
  // "track" sólo lo usa la tabla de trabajo (actualiza lastSearchMissing).
  function filterRows(rows, track) {
    const rawQ = state.search.trim();
    const tokens = rawQ ? rawQ.split(/[\s,;|\t\r\n]+/).map(s => s.trim()).filter(Boolean) : [];
    const isMultiToken = tokens.length >= 2;
    const matchedTokens = new Set();

    const matchesToken = (f, tok) => {
      // Un solo predicado para uno o varios términos. Antes el caso multi-palabra
      // ignoraba supervisor, estado y zona, y el de una palabra no incluía las
      // iniciales: "cesar castro" y "cc" no encontraban nada. Se compara sin tildes
      // ni mayúsculas, así "tomas" encuentra a "Tomás" y "cesar" a "César".
      const fold = (v) => CAT.foldText(v);
      const t = fold(tok);
      if (!t) return true;
      const tF = state.autoPrefixF && /^\d+$/.test(t) ? "f" + t : t;
      const supId = getSupId(f);
      const supObj = state.supervisors.get(supId) || {};
      const net = f.get("tipo") === "INTERMEDIO"; // poste de red: sin estado ni supervisor
      const haystack = [
        f.get("numero"),
        getPointCode(f),
        f.get("codigoTerreno"),
        getPointZoneIds(f).join(" "),
        f.get("tipoEquipo"),
        f.get("rolPT"),
        ...(net ? [f.get("sseeCode")] : [
          state.statuses.get(f.get("estadoEjec") || "pendiente")?.name,
          supObj.name,
          supObj.initials,
          supId
        ])
      ].map(fold).join(" ");
      return haystack.includes(t) || (tF !== t && haystack.includes(tF));
    };

    const out = rows.filter(f => {
      if (tokens.length > 0) {
        let anyHit = false;
        for (const tok of tokens) {
          if (matchesToken(f, tok)) {
            matchedTokens.add(tok.toUpperCase());
            anyHit = true;
          }
        }
        if (!anyHit) return false;
      }
      // S22: todos los filtros de columna activos pasan por el único predicado.
      if (!matchesColumnFilters(f)) return false;
      return true;
    });

    if (track) {
      state.lastSearchMissing = isMultiToken
        ? [...new Set(tokens.map(t => t.toUpperCase()).filter(t => !matchedTokens.has(t)))]
        : [];
    }
    return out;
  }

  // Postes de red visibles: interruptor propio + el mismo pipeline de filtros/búsqueda.
  function getVisibleNetworkPoles() {
    return selectNetworkPoles(getNetworkPoles(), state.showNetworkPoles, (rows) => filterRows(rows, false));
  }

  function pointStyleFn(f, resolution) {
    if (state.hidePoles) return null;
    const visibleSet = pointStyleFn._visibleSet;
    if (visibleSet && !visibleSet.has(f)) return null;

    const idx = state.points.indexOf(f);
    const isOpening = f.get("tipo") === "APERTURA";
    const isRemate = Boolean(f.get("esRemate"));
    const isIntermedio = Boolean(f.get("esIntermedio")) && !isOpening && !isRemate && !f.get("rolPT");
    const isFocused = state.focused === idx;
    const isSelected = state.selected.has(idx);
    const isLinkedPeer = pointStyleFn._linkedSet?.has(f) || false;
    // S31: el color lo decide el modo activo, no la forma del punto. En «Zona» el remate
    // y el intermedio conservan su tono propio (violeta / gris) porque no representan
    // una zona; en cualquier otro modo manda el canal elegido: si se pinta por
    // supervisor, un remate o un intermedio de CC salen naranjas como el resto de CC.
    // Antes los dos atajos se aplicaban siempre y secuestraban el color en Alt+1..4.
    const color = state.colorBy === "zone"
      ? (isRemate ? "#7C3AED" : isIntermedio ? "#64748B" : getPointColor(f))
      : getPointColor(f);
    const rolPT = String(f.get("rolPT") || "").trim();
    const showText = isIntermedio
      ? (isFocused || isSelected)
      : (state.labelMode === "siempre" || isFocused || isLinkedPeer || isRemate ||
         (state.labelMode === "cerca" && resolution < UMBRAL_ETIQUETA));
    const key = `${color}|${isOpening}|${isRemate}|${isIntermedio}|${isFocused}|${isSelected}|${isLinkedPeer}|${showText}|${state.labelContent}|${rolPT}`;

    let cache = styleCache.get(f);
    if (!cache) {
      cache = new Map();
      styleCache.set(f, cache);
    }
    if (cache.has(key)) return cache.get(key);

    // S21: el texto del mapa sale de un modo explícito, no de un fallback encadenado.
    // «N°» usa el número y, si falta, el código: nunca una etiqueta vacía. El rol queda
    // fuera a propósito: se solapaba con la numeración y ensuciaba el rótulo.
    const labelStr = isRemate
      ? `▲ ${getPointCode(f)}`
      : (() => {
          const num = String(f.get("numero") || "").trim();
          const code = getPointCode(f);
          const ssee = String(f.get("sseeCode") || "").trim();
          if (state.labelContent === "codigo") return code;
          if (state.labelContent === "ssee") return ssee || code;
          if (state.labelContent === "numeroCodigo") return `${num || code} · ${code}`;
          return num || code;
        })();

    const openRad = isFocused ? 14 : (isSelected || isLinkedPeer) ? 12 : 10;
    const openW = isFocused || isLinkedPeer ? 5 : 4;
    const mainStyle = new ol.style.Style({
      image: isOpening
        ? new ol.style.RegularShape({
            points: 4,
            radius: openRad,
            radius2: 0,
            angle: Math.PI / 4,
            stroke: new ol.style.Stroke({
              color,
              width: openW
            })
          })
        : isRemate
          ? new ol.style.RegularShape({
              points: 3,
              radius: isFocused ? 11 : 9,
              fill: new ol.style.Fill({ color }),
              stroke: new ol.style.Stroke({ color: "#FFFFFF", width: 2.5 })
            })
          : new ol.style.Circle({
              radius: isFocused ? 10.5 : (isSelected || isLinkedPeer) ? 9 : isIntermedio ? 4.5 : 7,
              fill: new ol.style.Fill({ color }),
              stroke: new ol.style.Stroke({
                color: isSelected ? "#1D4ED8" : isFocused ? "#0F172A" : isLinkedPeer ? "#DC2626" : "#FFFFFF",
                width: isSelected || isFocused || isLinkedPeer ? 3 : isIntermedio ? 1.5 : 2
              })
            }),
      text: showText ? new ol.style.Text({
        text: labelStr,
        font: "700 12px Arial,sans-serif",
        offsetY: isFocused ? -22 : -18,
        fill: new ol.style.Fill({ color: "#FFFFFF" }),
        stroke: new ol.style.Stroke({ color: "#0F172A", width: 3.5 })
      }) : undefined,
      zIndex: isFocused ? 100 : isLinkedPeer ? 80 : isSelected ? 50 : 10
    });
    const finalStyle = (isOpening && isSelected)
      ? [
          new ol.style.Style({
            image: new ol.style.RegularShape({
              points: 4,
              radius: openRad + 2,
              radius2: 0,
              angle: Math.PI / 4,
              stroke: new ol.style.Stroke({ color: "#1D4ED8", width: openW + 4.5 })
            })
          }),
          mainStyle
        ]
      : mainStyle;
    cache.set(key, finalStyle);
    return finalStyle;
  }

  function convexHullLonLat(lonLatPairs) {
    if (lonLatPairs.length < 3) return lonLatPairs.slice();
    const pts = lonLatPairs.slice().sort((a, b) => a[0] === b[0] ? a[1] - b[1] : a[0] - b[0]);
    const cross = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
    const lower = [];
    for (const p of pts) {
      while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], p) <= 0) lower.pop();
      lower.push(p);
    }
    const upper = [];
    for (let i = pts.length - 1; i >= 0; i--) {
      const p = pts[i];
      while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], p) <= 0) upper.pop();
      upper.push(p);
    }
    lower.pop();
    upper.pop();
    // Expandir un pequeño margen visual (~14 metros) alrededor de los postes para que el polígono envuelva limpio
    if (lower.length + upper.length >= 3) {
      const ring = lower.concat(upper);
      const cx = ring.reduce((s, p) => s + p[0], 0) / ring.length;
      const cy = ring.reduce((s, p) => s + p[1], 0) / ring.length;
      return ring.map(p => {
        const dx = p[0] - cx, dy = p[1] - cy;
        const dist = Math.hypot(dx, dy) || 1;
        return [Number((p[0] + (dx / dist) * 0.00014).toFixed(7)), Number((p[1] + (dy / dist) * 0.00012).toFixed(7))];
      });
    }
    return lower.concat(upper);
  }

  // R8 — las funciones de geometría cubiertas por el arnés viven en src/geo-core.js
  // (script clásico cargado antes que app.js). Se inyectan el estado y los helpers que
  // antes cerraban sobre este IIFE y se reciben las funciones listas para usar.
  const {
    getFeatureCoordinates, getZoneRingLonLat
  } = window.__C_GEO_CORE.createGeoCore({
    state,
    map,
    ol,
    getPointZoneIds,
    convexHullLonLat
  });

  function generateZonePolygonFromPoints(zoneId) {
    const z = state.zones.get(zoneId);
    if (!z) return false;
    const proj = map.getView().getProjection();
    const zPts = state.points
      .filter(f => f.getGeometry() && getPointZoneIds(f).includes(zoneId))
      .map(f => ol.proj.toLonLat(f.getGeometry().getCoordinates(), proj));
    if (zoneId === "D" && Array.isArray(state.graphNodes)) {
      for (const gn of state.graphNodes) {
        if (Array.isArray(gn.lonlat) && gn.lonlat.length === 2) zPts.push(gn.lonlat);
      }
    }
    if (zPts.length < 3) {
      showToast(`La zona "${z.name}" necesita al menos 3 puntos para autogenerar polígono (o dibújalo a mano).`, true);
      return false;
    }
    z.customRing = convexHullLonLat(zPts);
    markDirty();
    rebuildOverlayLayers();
    showToast(`Polígono de "${z.name}" generado y listo para editar.`);
    return true;
  }

  // S14: pintar el área y filtrar los puntos son dos decisiones distintas. `columnFilters["zona"]`
  // decide qué puntos pasan; `hiddenZoneAreas` decide qué relleno se pinta. Puro a
  // propósito: recibe sólo lo que necesita, y no puede ver el filtro de puntos.
  function isZoneAreaPainted(showHulls, hiddenAreas, zoneId) {
    return Boolean(showHulls) && !hiddenAreas.has(zoneId);
  }

  function rebuildOverlayLayers() {
    const visible = getFilteredPoints();
    pointStyleFn._visibleSet = new Set(visible);
    const proj = map.getView().getProjection();

    const focusedFeat = state.points[state.focused];
    const linkedPeers = focusedFeat
      ? (focusedFeat.get("tipo") === "APERTURA"
          ? getLinkedPostesForOpening(focusedFeat)
          : getLinkedOpeningsForPoste(focusedFeat))
      : [];
    pointStyleFn._linkedSet = new Set(linkedPeers);

    if (hullLayer) { map.removeLayer(hullLayer); hullLayer = null; }
    if (spanLayer) { map.removeLayer(spanLayer); spanLayer = null; }
    if (routeLayer) { map.removeLayer(routeLayer); routeLayer = null; }
    if (linkLayer) { map.removeLayer(linkLayer); linkLayer = null; }

    // 1. Polígonos D / T / F + Vértices de edición nativos
    if (state.showHulls && ol.geom?.Polygon) {
      const hullFeatures = [];
      // Una zona se dibuja sólo si no está oculta y, cuando tiene puntos, si al
      // menos uno sobrevive a los filtros: ocultar las ejecutadas tiene que
      // ocultar también el polígono de su zona, no sólo los pines.
      const zonesWithPoints = new Set();
      const zonesVisible = new Set();
      for (const f of state.points) for (const zid of getPointZoneIds(f)) zonesWithPoints.add(zid);
      for (const f of visible) for (const zid of getPointZoneIds(f)) zonesVisible.add(zid);
      for (const z of state.zones.values()) {
        if (!isZoneVisible(z.id)) continue;
        // El área apagada sólo apaga el relleno: los puntos de la zona siguen ahí.
        if (!isZoneAreaPainted(state.showHulls, state.hiddenZoneAreas, z.id)) continue;
        if (zonesWithPoints.has(z.id) && !zonesVisible.has(z.id)) continue;
        const ringLonLat = getZoneRingLonLat(z.id);
        if (!ringLonLat || ringLonLat.length < 3) continue;

        const mapRing = ringLonLat.map(pt => ol.proj.fromLonLat([Number(pt[0]), Number(pt[1])], proj));
        mapRing.push(mapRing[0]);
        const hf = new ol.Feature({ geometry: new ol.geom.Polygon([mapRing]), zoneId: z.id });

        const isEditingThis = (state.cursorMode === "edit-poly") && (!state.editingZoneId || state.editingZoneId === z.id);
        const styles = [
          new ol.style.Style({
            fill: new ol.style.Fill({ color: hexToRgba(z.color, isEditingThis ? 0.18 : 0.12) }),
            stroke: new ol.style.Stroke({
              color: z.color,
              width: isEditingThis ? 3 : 2.2,
              lineDash: z.id === "D" ? [8, 5] : undefined
            }),
            text: new ol.style.Text({
              text: z.name || z.id,
              font: "700 13px Arial,sans-serif",
              fill: new ol.style.Fill({ color: z.color }),
              stroke: new ol.style.Stroke({ color: "#FFFFFF", width: 4 })
            })
          })
        ];

        // Dibujar manillas de vértices blancos y puntos medios azules cuando estamos editando polígonos
        if (isEditingThis) {
          for (let i = 0; i < mapRing.length - 1; i++) {
            const curr = mapRing[i];
            const next = mapRing[i + 1];
            const vStyle = new ol.style.Style({
              geometry: new ol.geom.Point(curr),
              image: new ol.style.Circle({
                radius: 7,
                fill: new ol.style.Fill({ color: "#FFFFFF" }),
                stroke: new ol.style.Stroke({ color: z.color, width: 3 })
              }),
              zIndex: 200
            });
            styles.push(vStyle);

            // Punto medio para insertar un nuevo vértice arrastrando
            const mid = [(curr[0] + next[0]) / 2, (curr[1] + next[1]) / 2];
            const mStyle = new ol.style.Style({
              geometry: new ol.geom.Point(mid),
              image: new ol.style.Circle({
                radius: 4.5,
                fill: new ol.style.Fill({ color: z.color }),
                stroke: new ol.style.Stroke({ color: "#FFFFFF", width: 1.5 })
              }),
              zIndex: 190
            });
            styles.push(mStyle);
          }
        }

        hf.setStyle(styles);
        hullFeatures.push(hf);
      }

      // Si está dibujando un polígono nuevo, mostrar vista previa
      if (state.cursorMode === "draw-poly" && state.drawingCoords.length > 0) {
        const z = state.zones.get(state.editingZoneId) || { color: "#1D4ED8" };
        const ptsMap = state.drawingCoords.map(c => ol.proj.fromLonLat(c, proj));
        if (ptsMap.length >= 2 && ol.geom?.LineString) {
          const lf = new ol.Feature({ geometry: new ol.geom.LineString([...ptsMap, ptsMap[0]]) });
          lf.setStyle(new ol.style.Style({
            stroke: new ol.style.Stroke({ color: z.color, width: 2.5, lineDash: [5, 5] })
          }));
          hullFeatures.push(lf);
        }
        for (const pm of ptsMap) {
          const pf = new ol.Feature({ geometry: new ol.geom.Point(pm) });
          pf.setStyle(new ol.style.Style({
            image: new ol.style.Circle({
              radius: 6,
              fill: new ol.style.Fill({ color: "#FFFFFF" }),
              stroke: new ol.style.Stroke({ color: z.color, width: 3 })
            })
          }));
          hullFeatures.push(pf);
        }
      }

      if (hullFeatures.length) {
        hullLayer = new ol.layer.Vector({
          source: new ol.source.Vector({ features: hullFeatures }),
          zIndex: 99996
        });
        map.addLayer(hullLayer);
      }
    }

    // 2. Vectores de tramos MT (A->B) descubiertos en GNAT
    const NET_MAP_MAX = 5000; // tope de dibujo de postes de red por repintado
    const netPoles = !state.hidePoles && ol.geom?.LineString ? getVisibleNetworkPoles().slice(0, NET_MAP_MAX) : [];
    if (ol.geom?.LineString && ((state.showSpans && state.spans.length > 0) || netPoles.length > 0)) {
      const spanFeats = [];
      for (const sp of (state.showSpans ? state.spans : [])) {
        if (!Array.isArray(sp.coords) || sp.coords.length < 2) continue;
        const mapCoords = sp.coords.map(c => ol.proj.fromLonLat([Number(c[0]), Number(c[1])], proj));
        const sf = new ol.Feature({ geometry: new ol.geom.LineString(mapCoords), spanLabel: sp.display || `${sp.from}-${sp.to}` });
        sf.setStyle((feat, res) => {
          const wide = res > 15 ? 1.55 : res > 6 ? 1.25 : 1.0;
          return [
            new ol.style.Style({
              stroke: new ol.style.Stroke({ color: "rgba(255,255,255,0.9)", width: 6.5 * wide, lineCap: "round", lineJoin: "round" })
            }),
            new ol.style.Style({
              stroke: new ol.style.Stroke({ color: "#DC2626", width: 3.8 * wide, lineCap: "round", lineJoin: "round" }),
              text: state.labelMode === "siempre" ? new ol.style.Text({
                text: feat.get("spanLabel"),
                font: "600 10px Arial",
                fill: new ol.style.Fill({ color: "#991B1B" }),
                stroke: new ol.style.Stroke({ color: "#FFFFFF", width: 3 })
              }) : undefined
            })
          ];
        });
        spanFeats.push(sf);
      }
      if (netPoles.length) {
        for (const gn of netPoles) {
          const nf = new ol.Feature({ geometry: new ol.geom.Point(ol.proj.fromLonLat(gn.lonlat, proj)) });
          nf.setStyle(new ol.style.Style({
            image: new ol.style.Circle({
              radius: 2.6,
              fill: new ol.style.Fill({ color: "#475569" }),
              stroke: new ol.style.Stroke({ color: "#FFFFFF", width: 1 })
            })
          }));
          spanFeats.push(nf);
        }
      }
      if (spanFeats.length) {
        spanLayer = new ol.layer.Vector({
          source: new ol.source.Vector({ features: spanFeats }),
          zIndex: 99997
        });
        map.addLayer(spanLayer);
      }
    }

    // 3. Línea secuencial de ruta (1->2->3)
    if (state.showRoute && ol.geom?.LineString) {
      const routePts = visible
        .filter(f => (f.get("tipo") || "PUNTO") === "PUNTO")
        .slice()
        .sort((a, b) => Number(a.get("numero")) - Number(b.get("numero")));
      const coords = routePts
        .map(f => getFeatureCoordinates(f))
        .filter(c => c)
        .map(c => c.slice(0, 2));
      if (coords.length >= 2) {
        const rf = new ol.Feature({ geometry: new ol.geom.LineString(coords) });
        rf.setStyle(new ol.style.Style({
          stroke: new ol.style.Stroke({ color: "#1D4ED8", width: 2.5, lineDash: [8, 6] })
        }));
        routeLayer = new ol.layer.Vector({
          source: new ol.source.Vector({ features: [rf] }),
          zIndex: 99998
        });
        map.addLayer(routeLayer);
      }
    }

    // 4. Rayos entre poste enfocado y sus aperturas vinculadas
    if (state.showLinks && focusedFeat && linkedPeers.length > 0 && ol.geom?.LineString) {
      const origin = getFeatureCoordinates(focusedFeat);
      const linkFeats = origin
        ? linkedPeers
            .map(peer => getFeatureCoordinates(peer))
            .filter(c => c)
            .map(c => {
              const lf = new ol.Feature({ geometry: new ol.geom.LineString([origin.slice(0, 2), c.slice(0, 2)]) });
              lf.setStyle(new ol.style.Style({
                stroke: new ol.style.Stroke({ color: OPENING_COLOR, width: 2.2, lineDash: [4, 4] })
              }));
              return lf;
            })
        : [];
      if (linkFeats.length) {
        linkLayer = new ol.layer.Vector({
          source: new ol.source.Vector({ features: linkFeats }),
          zIndex: 99999
        });
        map.addLayer(linkLayer);
      }
    }

    if (vectorLayer) vectorLayer.changed();
  }

  function ensureVectorLayer() {
    if (vectorLayer) map.removeLayer(vectorLayer);
    vectorLayer = new ol.layer.Vector({
      source: new ol.source.Vector({ features: state.points }),
      zIndex: 100000,
      style: pointStyleFn
    });
    map.addLayer(vectorLayer);
  }

  function navigateTo(index) {
    const f = state.points[index];
    if (!f) return;
    state.focused = index;
    const view = map.getView();
    const zoom = Math.max(Number.isFinite(view.getZoom()) ? view.getZoom() : 0, 17.5);
    const xy = getFeatureCoordinates(f);
    if (!xy) return;
    const res = view.getResolutionForZoom?.(zoom);
    const drawerRightOffset = state.drawerOpen && !state.collapsed ? PANEL_CENTER_OFFSET : 0;
    const center = Number.isFinite(res) && drawerRightOffset
      ? [xy[0] + drawerRightOffset * res, xy[1]]
      : xy;
    view.animate({ center, zoom, duration: 250 });
    renderTable();
    rebuildOverlayLayers();
    tbody.querySelector(`tr[data-idx="${index}"]`)?.scrollIntoView({ block: "nearest" });
  }

  // R23·T23d: clic simple en una fila. Si el punto ya está a la vista no se mueve nada; si
  // está fuera (contando que el cajón tapa el lado derecho) se centra SIN cambiar el zoom.
  function panIfOutsideView(index) {
    const xy = getFeatureCoordinates(state.points[index]);
    const view = map.getView();
    const size = map.getSize();
    const res = view.getResolution();
    if (!xy || !size || !Number.isFinite(res)) return;
    const [minX, minY, maxX, maxY] = view.calculateExtent(size);
    const drawerOffset = state.drawerOpen && !state.collapsed ? PANEL_CENTER_OFFSET : 0;
    const margin = 16 * res; // el punto entero, no su borde
    const inside = xy[0] >= minX + margin && xy[0] <= maxX - 2 * drawerOffset * res - margin
      && xy[1] >= minY + margin && xy[1] <= maxY - margin;
    if (inside) return;
    if (shouldSaveView(state.viewReturn, index)) saveViewBeforeMove(index, "pan");
    view.animate({ center: [xy[0] + drawerOffset * res, xy[1]], duration: 250 });
  }

  // R23·T23g: la vista (centro y zoom) previa al primer movimiento causado por una fila.
  function saveViewBeforeMove(index, kind) {
    const view = map.getView();
    const center = view.getCenter();
    const zoom = view.getZoom();
    if (!center || !Number.isFinite(zoom)) { state.viewReturn = null; return; }
    state.viewReturn = { idx: index, center: [center[0], center[1]], zoom, kind };
  }

  // R23·T23g: único dueño de «centrar en el mapa» desde una fila (mira y Alt+clic). La decisión
  // es pura (decideLocate en table-core): repetir sobre la misma fila ya centrada vuelve a la vista previa.
  function locateRow(index) {
    const decision = decideLocate(state.viewReturn, index);
    if (decision.action === "revert") {
      const back = state.viewReturn;
      state.viewReturn = null;
      map.getView().animate({ center: back.center, zoom: back.zoom, duration: 250 });
      renderTable();
      return;
    }
    if (decision.save) saveViewBeforeMove(index, "center");
    else if (state.viewReturn) state.viewReturn.kind = "center";
    navigateTo(index);
  }

  function fitPoints(indices) {
    const coords = indices.map(i => getFeatureCoordinates(state.points[i])).filter(Boolean);
    if (!coords.length) return;
    if (coords.length === 1) { navigateTo(indices[0]); return; }
    const xs = coords.map(c => c[0]), ys = coords.map(c => c[1]);
    const padRight = state.drawerOpen && !state.collapsed ? PANEL_FIT_RIGHT_PAD : 40;
    map.getView().fit([Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)], {
      size: map.getSize(),
      padding: [70, padRight, 70, 40],
      maxZoom: 17.5,
      duration: 280
    });
  }

  // =========================================================================
  // 9. ALGORITMO INTERACTIVO DE RED MT: TRAMOS A->B, APERTURAS Y REMATES
  // =========================================================================
  function upsertPointOnMap({ codigo, codigoTerreno = "", numero = null, lonlat = null, tipo = "PUNTO", bloqueId = "D", bloques = ["D"], tipoEquipo = "", proteccionTipo = "", eptTipo = "", rolPT = "", accionPT = "", esRemate = false, esIntermedio = false, sseeCode = "", estadoEjec = "pendiente", observaciones = null, syncStatus = "ok", syncNote = "", gnatMeta = null, origin = "import" }) {
    const cleanCode = String(codigo || "").trim().toUpperCase();
    const cleanTer = String(codigoTerreno || "").trim().toUpperCase();
    const proj = map.getView().getProjection();
    const hasCoords = Array.isArray(lonlat) && lonlat.length === 2 && Number.isFinite(lonlat[0]) && Number.isFinite(lonlat[1]);

    const cleanSsee = String(sseeCode || "").replace(/^SSEE\s+/i, "").trim().toUpperCase();
    // Antiduplicados: asociar por código GNAT, código en terreno, código S/E, o cercanía <= 5 m del mismo tipo
    let existing = state.points.find(f => {
      if ((f.get("tipo") || "PUNTO") !== tipo) return false;
      const fc = getPointCode(f).toUpperCase();
      const ft = String(f.get("codigoTerreno") || "").toUpperCase();
      const fs = String(f.get("sseeCode") || "").replace(/^SSEE\s+/i, "").trim().toUpperCase();
      if (cleanCode && cleanCode !== "SIN CÓDIGO" && (fc === cleanCode || (ft && ft === cleanCode) || (fs && fs === cleanCode))) return true;
      if (cleanSsee && (fc === cleanSsee || (fs && fs === cleanSsee))) return true;
      if (cleanTer && (fc === cleanTer || (ft && ft === cleanTer))) return true;
      if (hasCoords) {
        const fcoords = getFeatureCoordinates(f);
        if (fcoords) {
          const fll = ol.proj.toLonLat(fcoords, proj);
          if (Number.isFinite(fll[0]) && Number.isFinite(fll[1]) && haversineMeters(fll, lonlat) <= 5) return true;
        }
      }
      return false;
    });

    if (existing) {
      // Qué dato manda lo decide reconcile-core (una sola regla): lo de GNAT pasa por applyGnatCoordinate
      // y reconcileField; una carga del usuario sólo reemplaza la coordenada y llena vacíos.
      let coordDiscrepancy = null;
      if (hasCoords) {
        if (origin === "gnat") {
          const dec = applyGnatCoordinate(existing, lonlat);
          if (dec.discrepancy) coordDiscrepancy = { ...dec.discrepancy, gnatLonLat: lonlat };
        } else {
          setCoordinate(existing, lonlat, origin);
        }
      }
      if (cleanCode && cleanCode !== "SIN CÓDIGO" && getPointCode(existing) === "Sin código") { existing.set("codigo", cleanCode); markFields(existing, ["codigo"], origin); }
      if (cleanTer && !existing.get("codigoTerreno")) existing.set("codigoTerreno", cleanTer);
      if (Number.isFinite(Number(numero)) && Number(numero) > 0) existing.set("numero", Number(numero));
      if (esRemate) { existing.set("esRemate", true); existing.set("esIntermedio", false); }
      if (gnatMeta) existing.set("gnatMeta", gnatMeta);
      const effProt = proteccionTipo || mapProtectionFromText(tipoEquipo) || (sseeCode ? "DF_XS" : "");
      const incoming = [
        ["tipoEquipo", tipoEquipo, origin],
        ["sseeCode", sseeCode, origin],
        ["proteccionTipo", effProt, proteccionTipo ? origin : "app"],
        ["eptTipo", eptTipo, origin]
      ];
      for (const [field, value, source] of incoming) {
        const disc = reconcileField(existing, field, value, source);
        if (disc) noteFieldDiscrepancy(existing, disc);
      }
      if (syncNote !== undefined && syncNote !== "") existing.set("syncNote", syncNote);
      if (estadoEjec && estadoEjec !== "pendiente") existing.set("estadoEjec", estadoEjec);
      if (Array.isArray(observaciones) && observaciones.length) {
        const curObs = Array.isArray(existing.get("observaciones")) ? existing.get("observaciones") : [];
        existing.set("observaciones", [...curObs, ...observaciones]);
      }
      if (syncStatus) existing.set("syncStatus", syncStatus);
      if (coordDiscrepancy) {
        existing.set("gnatMeta", { ...(existing.get("gnatMeta") || {}), discrepancy: coordDiscrepancy });
        existing.set("syncStatus", "mismatch");
      }
      if (bloqueId && !existing.get("bloqueId")) existing.set("bloqueId", bloqueId);
      const curBloques = Array.isArray(existing.get("bloques")) ? existing.get("bloques") : [];
      const cleanBloques = (bloques || []).filter(Boolean);
      if (cleanBloques.length) existing.set("bloques", [...new Set([...curBloques, ...cleanBloques])]);
      return existing;
    }

    const nextNum = Number.isFinite(Number(numero)) && Number(numero) > 0
      ? Number(numero)
      : 1 + Math.max(0, ...state.points.map(p => Number(p.get("numero")) || 0));
    const initGeom = hasCoords ? new ol.geom.Point(ol.proj.fromLonLat(lonlat, proj)) : null;
    const feat = new ol.Feature({
      geometry: initGeom,
      id: `${tipo === "APERTURA" ? "ap" : "p"}-${cleanCode || nextNum}-${Date.now()}-${Math.floor(Math.random()*999)}`,
      numero: nextNum,
      tipo,
      codigo: cleanCode || "Sin código",
      codigoTerreno: cleanTer,
      bloqueId: bloqueId || "",
      bloques: (bloques || []).filter(Boolean),
      aperturasIds: [],
      supervisorId: "default",
      tipoEquipo,
      rolPT,
      accionPT,
      esRemate,
      esIntermedio,
      sseeCode,
      proteccionTipo: proteccionTipo || mapProtectionFromText(tipoEquipo) || (sseeCode ? "DF_XS" : ""),
      eptTipo: eptTipo || (/ept/i.test(tipoEquipo || "") ? tipoEquipo : ""),
      gnatMeta: gnatMeta || null,
      syncNote: syncNote || "",
      estadoEjec: estadoEjec || "pendiente",
      observaciones: Array.isArray(observaciones) ? observaciones : [],
      syncStatus: syncStatus || (hasCoords ? "ok" : "loading")
    });
    markFields(feat, ["tipoEquipo", "sseeCode", "proteccionTipo", "eptTipo", "geometry"].filter((k) => (k === "geometry" ? hasCoords : feat.get(k))), origin);
    state.points.push(feat);
    return feat;
  }

  async function runMtNetworkDiscovery() {
    // 1. Determinar postes semilla (Seleccionados > Zona T > Zona F > Todos los postes)
    const proj = map.getView().getProjection();
    let seedFeats = selectedVisibleIndices().map(i => state.points[i]).filter(f => f && f.getGeometry());
    const nonApSel = seedFeats.filter(f => f.get("tipo") !== "APERTURA");
    if (nonApSel.length) seedFeats = nonApSel;
    const hasFilter = state.columnFilters.has("tipo") || state.columnFilters.has("zona") || Boolean(state.search.trim());
    if (!seedFeats.length && hasFilter) {
      seedFeats = getFilteredPoints().filter(f => f.getGeometry() && f.get("tipo") !== "APERTURA");
    }
    if (!seedFeats.length) {
      seedFeats = state.points.filter(f => f.getGeometry() && f.get("tipo") !== "APERTURA" && (getPointZoneIds(f).includes("T") || getPointZoneIds(f).includes("F")));
    }
    if (!seedFeats.length) {
      seedFeats = state.points.filter(f => f.get("tipo") !== "APERTURA");
    }
    if (!seedFeats.length && state.points.length) {
      seedFeats = [...state.points];
    }
    if (!seedFeats.length) {
      showToast("Agrega o selecciona al menos un poste en el mapa para analizar la red MT.", true);
      return;
    }

    const knownOpenings = new Set(
      state.points.filter(f => f.get("tipo") === "APERTURA").map(f => getPointCode(f).toUpperCase())
    );
    const seedCodes = new Set(seedFeats.map(f => getPointCode(f).toUpperCase()));

    const visitedNodes = []; // Array<{ id, lonlat, code }>
    const findNearNode = (lonlat, maxM = 6) => visitedNodes.find(n => haversineMeters(n.lonlat, lonlat) <= maxM) || null;

    const queue = [];
    for (const f of seedFeats) {
      const c = getPointCode(f).toUpperCase();
      const coords = getFeatureCoordinates(f);
      if (!coords) continue;
      let ll = ol.proj.toLonLat(coords, proj);
      if (!findNearNode(ll, 4)) {
        const nodeId = `N_${ll[0].toFixed(5)}_${ll[1].toFixed(5)}`;
        visitedNodes.push({ id: nodeId, lonlat: ll, code: c });
        queue.push({ id: nodeId, lonlat: ll, hintCode: c, hops: 0, isSeed: true, prevCoci: null });
      }
    }

    const discoveredOpenings = [];
    const discoveredRemates = [];
    const discoveredSpans = new Map(state.spans.map(s => [s.display, s]));
    const spanGeoCache = new Map();
    const graphNodeMap = new Map(state.graphNodes.map(n => [n.code, n]));
    const adjacency = new Map(); // nodeId -> Set<nodeId>
    const nodeMeta = new Map();  // nodeId -> { code, lonlat, sseeCode, coci3f, isOpening, isSeed }
    const boundaryNodeIds = new Set();
    const MAX_HOPS = 300;
    const MAX_NODES = 400;
    let cancelled = false;

    const addEdge = (idA, idB) => {
      if (!idA || !idB || idA === idB) return;
      if (!adjacency.has(idA)) adjacency.set(idA, new Set());
      if (!adjacency.has(idB)) adjacency.set(idB, new Set());
      adjacency.get(idA).add(idB);
      adjacency.get(idB).add(idA);
    };

    const getOrCreateNodeAt = (lonlat, hintCode = "") => {
      const near = findNearNode(lonlat, 6);
      if (near) {
        if (hintCode && !near.code) near.code = hintCode;
        return near;
      }
      const id = `N_${lonlat[0].toFixed(5)}_${lonlat[1].toFixed(5)}`;
      const node = { id, lonlat, code: hintCode };
      visitedNodes.push(node);
      return node;
    };

    setCursorMode("nav", "⚡ Analizando red MT por puntas de cable... (Esc para detener)");
    modeBannerAction.onclick = () => { cancelled = true; setCursorMode("nav"); };

    try {
      while (queue.length > 0 && visitedNodes.length <= MAX_NODES && !cancelled) {
        const cur = queue.shift();
        const labelNow = cur.hintCode || cur.id;
        modeBannerText.textContent = `⚡ Análisis MT: ${labelNow} (${nodeMeta.size} nodos · ${discoveredSpans.size} tramos · ${discoveredOpenings.length} aperturas)...`;

        let neighborhood = await inspectPoleNeighborhoodInGnat(cur.hintCode, cur.lonlat, [], true);
        if (cur.isSeed && neighborhood.spans.length === 0 && cur.hintCode && !cur.hintCode.startsWith("N_") && cur.hintCode !== "SIN CÓDIGO") {
          const snapped = await resolveCodeInGnat(cur.hintCode, true);
          if (snapped?.lonlat) {
            cur.lonlat = snapped.lonlat;
            neighborhood = await inspectPoleNeighborhoodInGnat(cur.hintCode, cur.lonlat, snapped.extraCoords || [], true);
          }
        }
        // Incluir tanto equipos en serie (Reconectador, Seccionador, Pole Top, DDCC) como Desconectadores Fusibles de arranque MT (ya filtrados sin fusibles de SSEE)
        const lineDevicesHere = neighborhood.devices;
        const rawDevCode = (lineDevicesHere[0]?.code || "").toUpperCase();
        // Priorizar código real del poste (alfanumérico) o del equipo de apertura (ej. FF8171, FA4181) antes que IDs numéricos del tramo
        const pickCode = () => {
          const cands = [neighborhood.detectedPoleCode, rawDevCode, cur.hintCode].map(x => String(x || "").trim().toUpperCase()).filter(Boolean);
          const alpha = cands.find(x => /^[A-Z]/.test(x) && !x.startsWith("N_"));
          return alpha || cands[0] || cur.id;
        };
        let nodeCode = pickCode();
        const sseeTag = neighborhood.sseeList[0] ? `SSEE ${neighborhood.sseeList[0]}` : "";

        // Verificar si coincide con una apertura ya declarada en el PT (por código o cercanía real <= 12m, sin cortar el poste anterior)
        const nearExistingOpening = state.points.find(f => {
          if (f.get("tipo") !== "APERTURA") return false;
          const fc = getPointCode(f).toUpperCase();
          if (fc === nodeCode || (rawDevCode && fc === rawDevCode)) return true;
          const fcoords = getFeatureCoordinates(f);
          if (!fcoords) return false;
          const fll = ol.proj.toLonLat(fcoords, proj);
          return haversineMeters(fll, cur.lonlat) <= 12;
        });
        if (nearExistingOpening) {
          nodeCode = getPointCode(nearExistingOpening).toUpperCase();
        }

        const isDeclaredOpening = knownOpenings.has(nodeCode) || Boolean(nearExistingOpening);
        const isPhysicallyOpen = lineDevicesHere.some(d => /abiert/i.test(d.realState || ""));
        const curCoci = neighborhood.coci3f;
        const goingDownstream = cur.prevCoci !== null && curCoci !== null && (curCoci < cur.prevCoci - 0.0005);
        // Si vamos aguas abajo (COCI_3F baja) y el equipo está cerrado y no fue fijado manualmente como apertura del PT,
        // queda sin energía al abrir aguas arriba -> continuar hasta encontrar los remates finales.
        const isOpening = isDeclaredOpening || isPhysicallyOpen || (lineDevicesHere.length > 0 && !goingDownstream);

        nodeMeta.set(cur.id, {
          code: nodeCode,
          lonlat: cur.lonlat,
          sseeCode: sseeTag,
          coci3f: neighborhood.coci3f,
          isOpening,
          isSeed: cur.isSeed || seedCodes.has(nodeCode)
        });
        graphNodeMap.set(nodeCode, { code: nodeCode, lonlat: cur.lonlat, coci3f: neighborhood.coci3f, sseeCode: sseeTag });

        const existingPt = state.points.find(f => getPointCode(f).toUpperCase() === nodeCode);
        if (existingPt && sseeTag) {
          const disc = reconcileField(existingPt, "sseeCode", sseeTag, "gnat");
          if (disc) noteFieldDiscrepancy(existingPt, disc);
        }

        if (isOpening) {
          boundaryNodeIds.add(cur.id);
          const eqName = lineDevicesHere[0]?.type || lineDevicesHere[0]?.display || "Apertura MT";
          const realSt = lineDevicesHere[0]?.realState ? ` (${lineDevicesHere[0].realState})` : "";
          if (nearExistingOpening) {
            if (eqName) {
              const disc = reconcileField(nearExistingOpening, "tipoEquipo", eqName, "gnat");
              if (disc) noteFieldDiscrepancy(nearExistingOpening, disc);
            }
          } else {
            upsertPointOnMap({
              codigo: nodeCode,
              lonlat: cur.lonlat,
              tipo: "APERTURA",
              bloqueId: "D",
              bloques: ["D"],
              tipoEquipo: eqName,
              origin: "gnat"
            });
          }
          if (!discoveredOpenings.some(x => x.code === nodeCode)) {
            discoveredOpenings.push({ code: nodeCode, equipo: `${eqName}${realSt}`, lonlat: cur.lonlat });
          }
          if (!cur.isSeed) {
            rebuildOverlayLayers();
            continue;
          }
        }

        // Pedir en 1 solo lote las geometrías LineString reales de los tramos que tocan este punto
        const missingIds = neighborhood.spans.map(s => s.id).filter(id => id > 0 && !spanGeoCache.has(id));
        if (missingIds.length) {
          const fetched = await fetchSpanGeometriesBatch(missingIds);
          for (const [fid, gdata] of fetched.entries()) spanGeoCache.set(fid, gdata);
        }

        for (const sp of neighborhood.spans) {
          const geo = spanGeoCache.get(sp.id);
          if (!geo) continue;

          // Guardar polilínea completa del tramo MT (sigue la curva real de GNAT)
          const key = [sp.from, sp.to].sort().join(" - ");
          discoveredSpans.set(key, {
            id: sp.id,
            from: sp.from,
            to: sp.to,
            display: `${sp.from} - ${sp.to}`,
            voltage: "mt",
            coords: geo.coords
          });

          // Determinar hacia qué punta(s) del cable saltar
          const dStart = haversineMeters(cur.lonlat, geo.start);
          const dEnd = haversineMeters(cur.lonlat, geo.end);
          const nextEndpoints = [];
          if (dStart > 6 && dEnd > 6) {
            // Semilla ligeramente desplazada del cable: explorar ambas puntas del tramo
            nextEndpoints.push(geo.start, geo.end);
          } else {
            nextEndpoints.push(dStart >= dEnd ? geo.start : geo.end);
          }

          for (const nextLL of nextEndpoints) {
            const otherHint = sp.from === nodeCode ? sp.to : sp.to === nodeCode ? sp.from : "";
            const existed = Boolean(findNearNode(nextLL, 6));
            const nbNode = getOrCreateNodeAt(nextLL, otherHint);
            addEdge(cur.id, nbNode.id);

            if (!existed && cur.hops < MAX_HOPS && visitedNodes.length <= MAX_NODES) {
              if (otherHint && knownOpenings.has(otherHint)) {
                boundaryNodeIds.add(nbNode.id);
                nodeMeta.set(nbNode.id, { code: otherHint, lonlat: nextLL, sseeCode: "", coci3f: null, isOpening: true, isSeed: false });
                upsertPointOnMap({ codigo: otherHint, lonlat: nextLL, tipo: "APERTURA", bloqueId: "D", bloques: ["D"], tipoEquipo: "Apertura MT (PT)", origin: "gnat" });
                if (!discoveredOpenings.some(x => x.code === otherHint)) {
                  discoveredOpenings.push({ code: otherHint, equipo: "Apertura MT (PT)", lonlat: nextLL });
                }
              } else {
                queue.push({ id: nbNode.id, lonlat: nextLL, hintCode: otherHint, hops: cur.hops + 1, isSeed: false, prevCoci: curCoci !== null ? curCoci : cur.prevCoci });
              }
            }
          }
        }

        state.spans = [...discoveredSpans.values()];
        state.graphNodes = [...graphNodeMap.values()];
        rebuildOverlayLayers();
      }

      // Detectar remates MT reales sobre el grafo de puntas (grado === 1 real, sin ser apertura ni semilla ni pendiente)
      const pendingIds = new Set(queue.map(q => q.id));
      for (const [nid, nbSet] of adjacency.entries()) {
        if (nbSet.size === 1 && !boundaryNodeIds.has(nid) && !pendingIds.has(nid)) {
          const meta = nodeMeta.get(nid);
          if (!meta || meta.isOpening || meta.isSeed) continue;
          upsertPointOnMap({
            codigo: meta.code,
            lonlat: meta.lonlat,
            tipo: "PUNTO",
            bloqueId: "D",
            bloques: ["D"],
            esRemate: true,
            sseeCode: meta.sseeCode || "",
            origin: "gnat"
          });
          if (!discoveredRemates.includes(meta.code)) discoveredRemates.push(meta.code);
        }
      }
    } finally {
      setCursorMode("nav");
    }

    const zoneD = state.zones.get("D");
    if (zoneD && (!Array.isArray(zoneD.customRing) || zoneD.customRing.length < 3)) {
      generateZonePolygonFromPoints("D");
    }
    const zoneT = state.zones.get("T");
    if (zoneT && (!Array.isArray(zoneT.customRing) || zoneT.customRing.length < 3)) {
      const tPts = state.points.filter(f => getPointZoneIds(f).includes("T"));
      if (tPts.length >= 3) generateZonePolygonFromPoints("T");
    }

    markDirty();
    refreshAll();
    openMtDiscoverySummaryModal({
      visitedCount: nodeMeta.size,
      spanCount: state.spans.length,
      openings: discoveredOpenings,
      remates: discoveredRemates,
      openQueue: queue.map(q => q.hintCode || q.id)
    });
  }



  function openMtDiscoverySummaryModal(summary) {
    openModalLayer();
    const card = el("div", "modal-card", null, modalBackdrop);
    const head = el("div", "modal-head", null, card);
    el("h2", "", "Resultado de Análisis MT (Tramos, Aperturas y Remates)", head);
    const bClose = el("button", "btn-outline", "Cerrar", head);
    bClose.onclick = closeModal;

    const body = el("div", "modal-body", null, card);
    const isClosed = summary.openings.length > 0 && summary.openQueue.length === 0;
    const banner = el("div", "", null, body);
    banner.style.cssText = `padding:10px 12px;border-radius:8px;font-weight:700;background:${isClosed ? "#DCFCE7" : "#FEF3C7"};color:${isClosed ? "#15803D" : "#92400E"};`;
    banner.textContent = isClosed
      ? `✓ Zona MT delimitada: ${summary.openings.length} apertura(s) y ${summary.remates.length} remate(s) cierran el tramo.`
      : `⚠️ Análisis parcial / para revisión del supervisor (${summary.openings.length} apertura(s) · ${summary.openQueue.length} rama(s) por verificar).`;

    el("div", "", `Postes MT trazados: ${summary.visitedCount} · Vectores A→B dibujados: ${summary.spanCount}`, body).style.fontSize = "12px";

    if (summary.openings.length) {
      el("div", "pop-title", "Aperturas detectadas / confirmadas (✕)", body);
      for (const op of summary.openings) {
        const row = el("div", "recent-item", null, body);
        el("strong", "", `✕ ${op.code}`, row).style.color = OPENING_COLOR;
        el("span", "", op.equipo, row).style.cssText = "font-size:12px;color:var(--text-secondary);";
      }
    }

    if (summary.remates.length) {
      el("div", "pop-title", "Remates aguas abajo detectados (▲)", body);
      el("div", "", summary.remates.join(", "), body).style.cssText = "font-size:12px;font-weight:600;color:#1E40AF;";
    }

    if (summary.openQueue.length) {
      el("div", "pop-title", "Ramas pendientes de cierre manual", body);
      el("div", "", summary.openQueue.join(", "), body).style.cssText = "font-size:12px;color:#92400E;";
    }

    const footer = el("div", "", null, body);
    footer.style.cssText = "display:flex;justify-content:flex-end;gap:8px;margin-top:6px;";
    const bEditPoly = el("button", "btn-outline", "✏️ Ajustar polígono D en mapa", footer);
    bEditPoly.onclick = () => {
      closeModal();
      startPolygonEditMode("D");
    };
    const bOk = el("button", "btn-primary", "Aceptar", footer);
    bOk.onclick = closeModal;
  }

  // =========================================================================
  // 10. EDITOR NATIVO DE POLÍGONOS (D / T / F) CON AUTOGUARDADO REAL
  // =========================================================================
  function startPolygonEditMode(zoneId = null) {
    state.editingZoneId = zoneId;
    if (zoneId) {
      const ring = getZoneRingLonLat(zoneId);
      const z = state.zones.get(zoneId);
      if (z && (!z.customRing || z.customRing.length < 3) && ring && ring.length >= 3) {
        z.customRing = ring.map(p => [p[0], p[1]]);
      }
    }
    setCursorMode(
      "edit-poly",
      `✏️ Editando polígono ${zoneId || "D/T/F"} · Arrastra círculos blancos · Arrastra punto medio para añadir · Clic derecho en vértice para borrar`
    );
    rebuildOverlayLayers();
  }

  function startPolygonDrawMode(zoneId) {
    state.editingZoneId = zoneId;
    state.drawingCoords = [];
    const z = state.zones.get(zoneId);
    setCursorMode(
      "draw-poly",
      `🖊 Dibujando polígono "${z?.name || zoneId}" · Haz clic en el mapa para marcar cada esquina (mín. 3) y pulsa Terminar`
    );
    rebuildOverlayLayers();
  }

  function finishPolygonDrawMode() {
    if (state.cursorMode === "draw-poly" && state.editingZoneId) {
      const z = state.zones.get(state.editingZoneId);
      if (z && state.drawingCoords.length >= 3) {
        z.customRing = state.drawingCoords.slice();
        markDirty();
        showToast(`Polígono "${z.name}" guardado. Puedes ajustar sus vértices.`);
      }
    }
    state.drawingCoords = [];
    state.editingZoneId = null;
    setCursorMode("nav");
    rebuildOverlayLayers();
  }

  // Hit-test sobre vértices y puntos medios de los polígonos en píxeles de pantalla
  function findPolygonVertexAtPixel(pixel) {
    const proj = map.getView().getProjection();
    for (const z of state.zones.values()) {
      if (state.editingZoneId && state.editingZoneId !== z.id) continue;
      const ring = getZoneRingLonLat(z.id);
      if (!ring || ring.length < 3) continue;
      // 1. Revisar vértices principales: el más cercano dentro del umbral, no el primero.
      let nearest = null;
      let nearestDist = Infinity;
      for (let i = 0; i < ring.length; i++) {
        const px = map.getPixelFromCoordinate(ol.proj.fromLonLat(ring[i], proj));
        if (!px) continue;
        const d = Math.hypot(px[0] - pixel[0], px[1] - pixel[1]);
        if (d <= 13 && d < nearestDist) {
          nearestDist = d;
          nearest = { zoneId: z.id, vertexIdx: i, isMidpoint: false };
        }
      }
      if (nearest) return nearest;
      // 2. Revisar puntos medios de aristas (para insertar nuevo vértice)
      for (let i = 0; i < ring.length; i++) {
        const next = ring[(i + 1) % ring.length];
        const midLonLat = [(ring[i][0] + next[0]) / 2, (ring[i][1] + next[1]) / 2];
        const px = map.getPixelFromCoordinate(ol.proj.fromLonLat(midLonLat, proj));
        if (px && Math.hypot(px[0] - pixel[0], px[1] - pixel[1]) <= 11) {
          return { zoneId: z.id, vertexIdx: i + 1, isMidpoint: true, midLonLat };
        }
      }
    }
    return null;
  }

  // Único dueño de la regla «cómo se borra un vértice de polígono». Lo invoca el
  // bloqueador de captura del contextmenu (modo edit-poly), no un listener paralelo.
  // Materializa el anillo igual que el arrastre, antes de probar el mínimo de 3
  // vértices, y guarda una instantánea de undo antes de mutar.
  function deletePolygonVertexAtPixel(pixel) {
    const vHit = findPolygonVertexAtPixel(pixel);
    if (!vHit || vHit.isMidpoint) return false;
    const z = state.zones.get(vHit.zoneId);
    if (!z) return false;
    if (!z.customRing) z.customRing = getZoneRingLonLat(vHit.zoneId).map(p => [p[0], p[1]]);
    if (!Array.isArray(z.customRing) || z.customRing.length <= 3) {
      showToast("Un polígono requiere mínimo 3 vértices.", true);
      return true;
    }
    pushUndoSnapshot("Editar polígono");
    z.customRing.splice(vHit.vertexIdx, 1);
    markDirty();
    rebuildOverlayLayers();
    showToast("Vértice eliminado del polígono.");
    return true;
  }

  const viewportEl = map.getViewport?.();
  if (viewportEl) {
    const blockGnatDuringPoly = (ev) => {
      if (state.cursorMode !== "edit-poly" && state.cursorMode !== "draw-poly") return;
      ev.stopPropagation();
      ev.stopImmediatePropagation?.();
      if (ev.type === "contextmenu" || ev.type === "dblclick") ev.preventDefault();
      if (ev.type === "contextmenu" && state.cursorMode === "edit-poly") {
        deletePolygonVertexAtPixel(map.getEventPixel(ev));
      }
    };
    for (const evName of ["mousedown", "mouseup", "click", "dblclick", "contextmenu"]) {
      viewportEl.addEventListener(evName, blockGnatDuringPoly, true);
    }

    viewportEl.addEventListener("pointerdown", (ev) => {
      if (state.cursorMode !== "edit-poly" || ev.button !== 0) return;
      const pixel = map.getEventPixel(ev);
      const hit = findPolygonVertexAtPixel(pixel);
      if (!hit) return;
      ev.stopPropagation();
      ev.preventDefault();
      const z = state.zones.get(hit.zoneId);
      if (!z.customRing) z.customRing = getZoneRingLonLat(hit.zoneId).map(p => [p[0], p[1]]);
      if (hit.isMidpoint) {
        z.customRing.splice(hit.vertexIdx, 0, [hit.midLonLat[0], hit.midLonLat[1]]);
      }
      pushUndoSnapshot("Editar polígono");
      draggingVertex = { zoneId: hit.zoneId, vertexIdx: hit.vertexIdx };
      rebuildOverlayLayers();
    }, true);

    viewportEl.addEventListener("pointermove", (ev) => {
      if (!draggingVertex) return;
      ev.stopPropagation();
      ev.preventDefault();
      const pixel = map.getEventPixel(ev);
      const coord = map.getCoordinateFromPixel(pixel);
      if (!coord) return;
      const [lon, lat] = ol.proj.toLonLat(coord, map.getView().getProjection());
      const z = state.zones.get(draggingVertex.zoneId);
      if (z && Array.isArray(z.customRing) && z.customRing[draggingVertex.vertexIdx]) {
        z.customRing[draggingVertex.vertexIdx] = [Number(lon.toFixed(7)), Number(lat.toFixed(7))];
        rebuildOverlayLayers();
      }
    }, true);

    w.addEventListener("pointerup", () => {
      if (draggingVertex) {
        draggingVertex = null;
        markDirty();
        showToast("Polígono actualizado y guardado.");
      }
    }, true);
  }

  // =========================================================================
  // 11. RENDER DE TABLA, CHIPS DINÁMICOS Y BARRA CONTEXTUAL
  // =========================================================================
  // S22: autofiltro de columna. El universo de valores sale de `columnValues`, el mismo
  // accessor que pintan las celdas, así el filtro no puede discrepar de lo que se ve.
  // El buscador MANDA la selección (como Excel): escribir «syd» marca sólo lo que
  // coincide, y con «Añadir al filtro actual» suma en vez de reemplazar. Nada se aplica
  // hasta Aplicar: media palabra tipeada no debe reescribir la tabla.
  function openColumnFilterPopover(anchorEl, col) {
    const current = state.columnFilters.get(col.id) || null;
    const counts = new Map();
    for (const f of state.points) {
      for (const raw of columnValues(f, col.id)) {
        const text = String(raw === undefined || raw === null ? "" : raw).trim();
        const key = text === "" ? EMPTY_FILTER_KEY : CAT.foldText(text);
        const entry = counts.get(key) || { label: text === "" ? "(Vacías)" : text, n: 0 };
        entry.n += 1;
        counts.set(key, entry);
      }
    }
    const keys = [...counts.keys()].sort((a, b) => (a === EMPTY_FILTER_KEY ? 1 : b === EMPTY_FILTER_KEY ? -1 : String(counts.get(a).label).localeCompare(String(counts.get(b).label), "es", { numeric: true })));
    // Sin filtro aplicado, todo está marcado: es el estado inicial de Excel y el que
    // hace que desmarcar dos valores se lea como «quita estos dos».
    const picked = new Set(current ? [...current] : keys);
    const r = anchorEl.getBoundingClientRect();

    showPopoverAt(r.left, r.bottom + 4, (pop) => {
      pop.style.minWidth = "248px";
      el("div", "pop-title", `Filtrar: ${col.label || col.id}`, pop);

      const searchWrap = el("div", "", null, pop);
      searchWrap.style.cssText = "padding:2px 6px 6px;";
      const inp = el("input", "", null, searchWrap);
      inp.type = "search";
      inp.placeholder = "Buscar valor…";
      inp.style.cssText = "width:100%;box-sizing:border-box;padding:4px 6px;font-size:12px;border:1px solid var(--border);border-radius:6px;";

      const addRow = el("label", "", null, pop);
      addRow.style.cssText = "display:flex;align-items:center;gap:6px;padding:0 6px 6px;font-size:11px;cursor:pointer;";
      const addChk = el("input", "", null, addRow);
      addChk.type = "checkbox";
      el("span", "", "Añadir al filtro actual", addRow);

      const list = el("div", "", null, pop);
      list.style.cssText = "max-height:206px;overflow-y:auto;padding:0 4px;";

      const foot = el("div", "", null, pop);
      foot.style.cssText = "display:flex;gap:6px;padding:6px;";

      const shown = () => {
        const term = CAT.foldText(inp.value.trim());
        return term ? keys.filter((k) => String(counts.get(k).label).toLowerCase().includes(term)) : keys;
      };

      const paint = () => {
        list.textContent = "";
        const visible = shown();
        for (const key of visible) {
          const row = el("label", "", null, list);
          row.style.cssText = "display:flex;align-items:center;gap:6px;padding:2px 4px;font-size:12px;cursor:pointer;";
          const cb = el("input", "", null, row);
          cb.type = "checkbox";
          cb.checked = picked.has(key);
          cb.onchange = () => { if (cb.checked) picked.add(key); else picked.delete(key); };
          const txt = el("span", "", counts.get(key).label, row);
          txt.style.cssText = "flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;";
          const n = el("span", "", String(counts.get(key).n), row);
          n.style.cssText = "color:#94A3B8;font-size:10px;";
        }
        allChk.checked = visible.length > 0 && visible.every((k) => picked.has(k));
        allChk.indeterminate = !allChk.checked && visible.some((k) => picked.has(k));
      };

      const allRow = el("label", "", null, pop);
      allRow.style.cssText = "display:flex;align-items:center;gap:6px;padding:2px 10px 4px;font-size:11px;font-weight:600;cursor:pointer;";
      const allChk = el("input", "", null, allRow);
      allChk.type = "checkbox";
      el("span", "", "Seleccionar todo", allRow);
      allChk.onchange = () => {
        const visible = shown();
        if (allChk.checked) visible.forEach((k) => picked.add(k));
        else visible.forEach((k) => picked.delete(k));
        paint();
      };

      // El buscador manda la selección; el check decide si suma o reemplaza.
      inp.oninput = () => {
        const term = CAT.foldText(inp.value.trim());
        if (term) {
          const hits = keys.filter((k) => String(counts.get(k).label).toLowerCase().includes(term));
          if (!addChk.checked) picked.clear();
          hits.forEach((k) => picked.add(k));
        }
        paint();
      };

      const bApply = el("button", "btn-primary", "Aplicar", foot);
      bApply.style.cssText = "flex:1;justify-content:center;padding:4px 8px;font-size:11px;";
      bApply.onclick = () => {
        // Marcar todo es equivalente a no filtrar: se guarda null para que el chip
        // desaparezca y el estado no mienta diciendo que hay un filtro activo.
        if (picked.size === keys.length) state.columnFilters.delete(col.id);
        else state.columnFilters.set(col.id, new Set(picked));
        closePopover();
        refreshAll();
      };
      const bClear = el("button", "btn-outline", "Limpiar", foot);
      bClear.style.cssText = "padding:4px 8px;font-size:11px;";
      bClear.onclick = () => { state.columnFilters.delete(col.id); closePopover(); refreshAll(); };

      paint();
      inp.focus();
    }, { anchor: anchorEl });
  }

  // R11 — Precarga de postes en segundo plano. Guarda en gnat_catalog con la misma forma
  // que resolveCodeInGnat (poste simple), de modo que resolver un código precargado cueste 0 consultas.
  // R18 S4: los cerrados de corridas anteriores (clave v1) descartaban filas: no sirven. UNA sola definición.
  const PREFETCH_CLOSED_KEY = "prefetch_done_prefixes_v2";
  // R18 S2: primera coordenada de una geometría no puntual ([x,y] anidado a cualquier profundidad).
  function firstCoordinate(c) {
    let cur = c;
    while (Array.isArray(cur) && Array.isArray(cur[0])) cur = cur[0];
    return Array.isArray(cur) && cur.length >= 2 && Number.isFinite(Number(cur[0])) && Number.isFinite(Number(cur[1])) ? [Number(cur[0]), Number(cur[1])] : null;
  }
  const prefetch = { core: null, saved: 0, running: false, paused: false, error: "" };
  function getPrefetchCore() {
    if (prefetch.core) return prefetch.core;
    prefetch.core = window.__C_PREFETCH_CORE.createPrefetchCore({
      enumerate: window.__C_ENUMERATE_CORE,
      now: () => Date.now(),
      lastUserActivity: () => lastUserGnatAt,
      userBusy: () => userGnatInflight > 0,
      sleep: (ms) => new Promise((r) => w.setTimeout(r, ms)),
      onProgress: (p) => {
        prefetch.saved = p.saved; prefetch.running = p.running; prefetch.paused = p.paused; prefetch.stats = p.stats || prefetch.stats;
        const nowMs = Date.now();
        if (!p.running || nowMs - (prefetch.lastNetRefresh || 0) > 5000) { prefetch.lastNetRefresh = nowMs; refreshNetworkCache(); }
        renderFilterControls();
        renderCatalogBlock();
      },
      search: async (prefix) => {
        const res = await gnatRequestRaw("svc_wmc.php", w.Ext.apply({
          action: "textual_search", query: prefix, page: 1, start: 0, limit: window.__C_ENUMERATE_CORE.SEARCH_LIMIT
        }, w.webMap_.getViewportParams()), 5000); // R16 S2: tope 5 s (un fallo se difiere, no detiene)
        const rows = Array.isArray(res) ? res : (Array.isArray(res?.rows) ? res.rows : []);
        return rows.map((r) => {
          const disp = String(r?.display || "").trim();
          const m = CODE_AT_START.exec(disp);
          const candidate = Boolean(m) && !parseSpanPair(disp) && !EXCLUDE_NON_POLE_REGEX.test(disp);
          // R17: 'pole' | 'device' (apertura: mismo código que el poste) | 'other'
          const kind = candidate && POLE_CLASS_REGEX.test(disp) ? "pole" : candidate && isOpeningOnlyText(disp) ? "device" : "other";
          return {
            code: m ? m[1].toUpperCase() : "",
            display: disp,
            objectId: Number(r.object_id),
            surrogateId: Number(r.surrogate_in_map_id || r.object_id),
            pole: kind === "pole",
            kind,
            raw: r // R18: la fila original, para gnat_objects
          };
        });
      },
      geo: async (ids) => {
        const geo = await gnatRequestRaw("svc_wmc.php", w.Ext.apply({
          action: "get_objects_geojson", object_ids: w.Ext.encode(ids)
        }, w.webMap_.getViewportParams()), 10000); // R16 S2: tope 10 s
        const feats = Array.isArray(geo?.features) ? geo.features : (geo?.geometry ? [geo] : []);
        return feats.map((ft, fi) => {
          const geomType = ft?.geometry?.type || null;
          // R18 S2: Point/MultiPoint por el extractor existente; línea/polígono = primera coordenada (no la geometría completa).
          const lonlat = geomType === "Point" || geomType === "MultiPoint" ? extractPointFromGeoJsonFeature(ft) : firstCoordinate(ft?.geometry?.coordinates);
          return {
            id: Number(ft?.id || ft?.properties?.object_id || ft?.properties?.surrogate_in_map_id || ids[fi] || 0),
            lonlat, geomType
          };
        });
      },
      // R16 S3: la pantalla no se apaga mientras la precarga corre; sin soporte, no hace nada.
      wakeLock: {
        acquire: async () => {
          if (!window.navigator || !window.navigator.wakeLock) return null; // pantalla de ESTA página, no del iframe de GNAT
          const sentinel = await window.navigator.wakeLock.request("screen");
          return () => sentinel.release();
        }
      },
      // R14: prefijos cerrados y códigos ya guardados persisten entre sesiones (almacén settings / gnat_catalog).
      loadClosed: async () => (await dbGetSetting(PREFETCH_CLOSED_KEY)) || [],
      saveClosed: async (list) => { await dbSaveSetting(PREFETCH_CLOSED_KEY, list); prefetch.closed = list.length; },
      hasObject: (objectId) => dbHasGnatObject(objectId),
      saveObjects: (list) => dbPutGnatObjects(list),
      has: async (code, row) => {
        const cur = await dbGetGnatCache(code);
        if (!cur) return false;
        if (row && row.kind === "device") return (cur.devices || []).some((d) => Number(d.objectId) === Number(row.objectId) && d.lonlat);
        return !cur.deviceOnly; // un código solo con aparatos todavía necesita su poste
      },
      // R17 S2/S3: misma forma que resolveCodeInGnat; el aparato lleva su coordenada. La fusión la decide
      // mergePrefetchEntry (único dueño): no pisa entradas resueltas ni duplica aparatos por objectId.
      save: async (r) => {
        const disp = String(r.display || r.code);
        const entry = {
          kind: r.kind,
          code: r.code,
          rawCode: r.code,
          lonlat: r.lonlat,
          extraCoords: [],
          display: disp,
          protId: mapProtectionFromText(disp),
          objectId: Number(r.objectId),
          surrogateId: Number(r.surrogateId),
          isOpeningDevice: r.kind === "device",
          isSsee: SSEE_CLASS_REGEX.test(disp),
          devices: r.kind === "device" ? [{ objectId: Number(r.objectId), surrogateId: Number(r.surrogateId), display: disp, lonlat: r.lonlat }] : [],
          spans: []
        };
        const existing = await dbGetGnatCache(r.code);
        const merged = window.__C_PREFETCH_CORE.mergePrefetchEntry(existing || null, entry);
        if (merged !== existing) await dbPutGnatCache(merged);
      }
    });
    return prefetch.core;
  }

  // R16 S4: fase, consultas, cerrados y diferidos para chip e Info.
  const PREFETCH_PHASES = { proyecto: "proyecto", F: "F (F0-FZ)", otras: "otras iniciales", diferidos: "reintento de diferidos" };
  function prefetchProgressText() {
    const st = prefetch.stats;
    if (!st || !st.phase) return "";
    return `fase ${PREFETCH_PHASES[st.phase] || st.phase} · ${st.queries} consultas · ${prefetch.closed ?? "?"} prefijos cerrados · ${st.deferred} diferidos`;
  }

  function onPrefetchClick(full = false) {
    const core = getPrefetchCore();
    if (prefetch.running && !prefetch.paused) { core.pause(); return; }
    if (prefetch.running && prefetch.paused) { core.resume(); return; }
    // R12 S4: los puntos de las zonas D/T/F se siembran antes que el resto.
    const codes = window.__C_PREFETCH_CORE.prioritizeCodes(state.points, getPointCode, getPointZoneIds);
    prefetch.full = full;
    core.start(codes, { full }).catch((e) => {
      prefetch.error = String(e?.message || e);
      prefetch.running = false;
      renderFilterControls();
      renderCatalogBlock();
    });
  }

  // R25·S6 — el panel de filtros se divide por ROL, cada uno con su propio patrón visual:
  //   alcance      → control segmentado (Todos | Postes | Aperturas | Red): UNO elegido;
  //   filtros      → botones desplegables con insignia de cantidad: abren los popovers de siempre;
  //   activos      → fichas removibles + «Limpiar todo», derivadas del estado que ya filtra.
  // Nada de esto es un modelo de filtro nuevo: todo lee y escribe state.columnFilters, state.search,
  // state.hiddenZoneAreas y state.showNetworkPoles, como los chips que reemplaza. Las reglas de alcance y
  // de fichas son puras y viven en src/table-core.js (scopeOf, setScope, buildFilterTokens).
  const tokenColumnLabel = (colId) => ({ sup: "Supervisor", tipo: "Tipo" }[colId] || TABLE_COLUMNS.find((c) => c.id === colId)?.label || colId);
  const tokenValueLabel = (colId, key) => {
    if (key === EMPTY_FILTER_KEY) {
      const anyEmpty = state.points.some((f) => {
        const vals = columnValues(f, colId);
        return vals.length === 0 || vals.some((v) => String(v === undefined || v === null ? "" : v).trim() === "");
      });
      return !anyEmpty ? "" : colId === "zona" ? "Sin zona" : colId === "estado" ? "Sin estado" : "(Vacías)";
    }
    if (colId === "tipo") return { punto: "Postes", apertura: "Aperturas", remate: "Remates" }[key] || key;
    if (colId === "zona") { for (const z of state.zones.values()) if (zoneKey(z.id) === key) return z.name || z.id; }
    if (colId === "estado") { for (const st of state.statuses.values()) if (statusKey(st) === key) return st.name; }
    for (const f of state.points) {
      for (const raw of columnValues(f, colId)) {
        const text = String(raw === undefined || raw === null ? "" : raw).trim();
        if (text && CAT.foldText(text) === key) return text;
      }
    }
    return key;
  };

  function renderFilterControls() {
    filterBar.replaceChildren();
    const { scopeOf, setScope, buildFilterTokens } = window.__C_TABLE_CORE;
    const tipoFilter = state.columnFilters.get("tipo") || null;
    const scope = scopeOf(tipoFilter);
    const writeTipo = (next) => {
      if (next) state.columnFilters.set("tipo", next);
      else state.columnFilters.delete("tipo");
    };

    // (a) Alcance: segmentado. Postes y Aperturas escriben columnFilters["tipo"] (inclusión), igual que
    // antes: el chip «Aperturas» (con una ✕ decorativa) era sólo el filtro de tipo APERTURA, no una acción de cerrar.
    const seg = el("div", "seg", null, filterBar);
    seg.setAttribute("role", "group");
    seg.setAttribute("aria-label", "Alcance de la tabla");
    const segBtn = (label, isOn, onClick, title, extraClass = "") => {
      const b = el("button", "seg-btn" + (isOn ? " on" : "") + extraClass, label, seg);
      b.setAttribute("aria-pressed", isOn ? "true" : "false");
      b.title = title;
      b.onclick = onClick;
      return b;
    };
    segBtn("Todos", scope === "todos", () => { writeTipo(setScope(tipoFilter, "todos")); refreshAll(); }, "Postes y aperturas, sin filtro de tipo");
    segBtn("Postes", scope === "postes", () => { writeTipo(setScope(tipoFilter, "postes")); refreshAll(); }, "Sólo postes");
    segBtn("Aperturas", scope === "aperturas", () => { writeTipo(setScope(tipoFilter, "aperturas")); refreshAll(); }, "Sólo aperturas");
    const netCount = getNetworkPoles().length;
    if (netCount > 0) {
      // Interruptor propio de siempre (los postes de red no están en la tabla): con un filtro de tipo que no
      // incluya intermedios, se ocultan.
      segBtn(`Red (${netCount})`, state.showNetworkPoles, () => {
        state.showNetworkPoles = !state.showNetworkPoles;
        refreshAll();
      }, "Postes de la red (recorrido + precarga) que no están en la tabla. Interruptor propio: con un filtro de tipo activo que no incluya intermedios, se ocultan.", " seg-net");
    }

    // (b) Filtros: desplegables con insignia. Cada uno abre su popover existente.
    const dd = el("div", "filter-dd", null, filterBar);
    const fbtn = (label, count, title, onOpen) => {
      const b = el("button", "fbtn" + (count > 0 ? " active" : ""), null, dd);
      const t = el("span", "", count > 0 ? `${label} · ` : label, b);
      if (count > 0) el("span", "fbadge", String(count), t);
      t.appendChild(doc.createTextNode(" ▾"));
      b.title = title;
      b.setAttribute("aria-label", count > 0 ? `${label}, ${count} activos` : label);
      b.onclick = (ev) => onOpen(ev.currentTarget);
      return b;
    };
    // La insignia cuenta los valores que el filtro deja pasar y que algún punto tiene (como la ficha).
    const activeCount = (colId) => [...(state.columnFilters.get(colId) || [])].filter((k) => tokenValueLabel(colId, k) !== "").length;
    const supAll = [...new Set(state.points.map((f) => getSupId(f)))];
    if (supAll.length > 1) {
      fbtn("Supervisor", activeCount("sup"), "Filtrar por supervisor", openSupervisorsVisibilityPopover);
    }
    fbtn("Zonas", state.columnFilters.has("zona") ? activeCount("zona") : state.hiddenZoneAreas.size, "Mostrar u ocultar el área pintada de cada zona y filtrar sus puntos", openZonesVisibilityPopover);
    fbtn("Estados", activeCount("estado"), "Filtrar por estado de ejecución o crear nuevos estados", openStatusesVisibilityPopover);
    const remateCount = state.points.filter((f) => f.get("esRemate")).length;
    const remateOn = Boolean(tipoFilter && tipoFilter.has(CAT.foldText("REMATE")));
    if (remateCount > 0 || remateOn) {
      const rb = el("button", "fbtn fbtn-toggle" + (remateOn ? " active" : ""), null, dd);
      el("span", "dot", null, rb).style.background = "#7C3AED";
      el("span", "", `Remates (${remateCount})`, rb);
      rb.setAttribute("aria-pressed", remateOn ? "true" : "false");
      rb.title = "Mostrar sólo remates. Combinable con Postes o Aperturas";
      rb.onclick = () => {
        const cur = new Set(state.columnFilters.get("tipo") || []);
        const k = CAT.foldText("REMATE");
        if (cur.has(k)) cur.delete(k); else cur.add(k);
        writeTipo(cur.size ? cur : null);
        refreshAll();
      };
    }

    // (c) Filtros activos: una ficha por filtro, con la ✕ en la ficha, y «Limpiar todo». Sin filtros, no hay fila.
    const tokens = buildFilterTokens({
      columnFilters: state.columnFilters,
      search: state.search,
      hiddenZoneAreas: state.hiddenZoneAreas.size,
      columnLabel: tokenColumnLabel,
      valueLabel: tokenValueLabel
    });
    const row = el("div", "filter-tokens" + (tokens.length === 0 ? " hidden" : ""), null, filterBar);
    for (const tk of tokens) {
      const chipEl = el("span", "ftoken", null, row);
      el("span", "", tk.label, chipEl);
      const x = el("button", "ftoken-x", "✕", chipEl);
      labelBtn(x, `Quitar el filtro ${tk.label}`);
      x.onclick = () => {
        if (tk.kind === "column") state.columnFilters.delete(tk.colId);
        else if (tk.kind === "search") { searchInput.value = ""; state.search = ""; state.lastSearchMissing = []; }
        else { state.hiddenZoneAreas.clear(); markDirty(); }
        refreshAll();
      };
    }
    if (tokens.length > 0) {
      const clr = el("button", "ftoken-clear", "Limpiar todo", row);
      labelBtn(clr, "Quitar todos los filtros activos");
      clr.onclick = () => {
        state.hiddenZoneAreas.clear();
        state.columnFilters.clear();
        searchInput.value = "";
        state.search = "";
        state.lastSearchMissing = [];
        markDirty();
        refreshAll();
      };
    }

    // (d) Columnas: ícono del encabezado de la tabla; sólo cambia el rótulo con la cantidad de ocultas.
    const hiddenColCount = TABLE_COLUMNS.filter((c) => state.hiddenColumns.has(c.id)).length;
    labelBtn(btnColumns, hiddenColCount > 0 ? `Columnas: mostrar u ocultar columnas de la tabla (${hiddenColCount} ocultas)` : "Columnas: mostrar u ocultar columnas de la tabla");
  }

  // S20: la selección es siempre un subconjunto de lo visible, igual que en Excel: una
  // fila que el filtro esconde deja de estar seleccionada. Así no quedan acciones sobre
  // cosas que no se ven, ni selección vieja acumulada cuando buscás códigos nuevos.
  // Ese invariante se sostiene en un solo punto —pruneSelection, al repintar la tabla— y
  // ninguna acción lee el Set crudo: todas pasan por selectedVisibleIndices.
  function visibleIndexSet() {
    const order = new Map();
    state.points.forEach((f, i) => order.set(f, i));
    const vis = new Set();
    for (const f of getFilteredPoints()) {
      const i = order.get(f);
      if (i !== undefined) vis.add(i);
    }
    return vis;
  }

  function pruneSelection() {
    if (state.selected.size === 0) return;
    const vis = visibleIndexSet();
    for (const idx of Array.from(state.selected)) {
      if (!vis.has(idx)) state.selected.delete(idx);
    }
  }

  function selectedVisibleIndices() {
    const vis = visibleIndexSet();
    return Array.from(state.selected).filter((i) => vis.has(i));
  }

  // R24 — piezas de celda compartidas por el cajón y la Vista tabla: un solo dueño de cómo se
  // dibuja una pastilla de zona, la insignia del supervisor y el estado. Antes vivían en línea
  // dentro de renderTable; la vista tabla las consume en vez de copiarlas.
  function zonePillsEl(zids) {
    // Todas las zonas, sin tope. Van en un contenedor que envuelve: en una celda
    // angosta el chip se comprimía hasta quedar en su borde y se veía como dos
    // arcos sueltos, que era lo que el chip viejo mostraba.
    const zWrap = doc.createElement("div");
    zWrap.className = "zone-pill-wrap";
    for (const zid of zids) {
      const z = state.zones.get(zid);
      const pill = doc.createElement("span");
      pill.className = "zone-pill";
      const c = z?.color || HIGH_CONTRAST_PALETTE[0];
      pill.style.background = hexToRgba(c, 0.16);
      pill.style.color = "#0F172A";
      pill.style.border = `1px solid ${c}`;
      pill.textContent = zid;
      pill.title = z?.name || zid;
      zWrap.appendChild(pill);
    }
    return zWrap;
  }

  function supBadgeEl(color, initials) {
    const b = doc.createElement("span");
    b.className = "sup-badge";
    b.style.background = color;
    b.style.color = contrastText(color);
    b.textContent = initials;
    return b;
  }

  function statusLabelInto(parent, name, color) {
    const d = doc.createElement("span");
    d.className = "status-dot";
    d.style.background = color;
    parent.appendChild(d);
    const t = doc.createElement("span");
    t.textContent = name;
    parent.appendChild(t);
  }

  // R23·T23b: dos conceptos. `state.selected` = casillas (barra y acciones); el clic simple
  // sólo fija la selección SUAVE (`state.focused`: sombreado de fila y punto resaltado en
  // el mapa) y no toca las casillas. Ctrl/Cmd alterna una casilla; Shift suma el rango
  // desde el último punto tocado (incluido) sobre lo visible.
  // R23·T23d: el clic simple no hace zoom: sólo panea sin cambiar el zoom si el punto
  // quedó fuera de la vista. Centrar con zoom es explícito: Alt+clic o el botón de mira.
  // R24·S4: un solo dueño. El cajón y la Vista tabla llaman acá con el evento (o un objeto
  // con shiftKey/ctrlKey/metaKey/altKey).
  function onPointRowClick(idx, ev) {
    const plainClick = !ev.shiftKey && !ev.ctrlKey && !ev.metaKey;
    // El rango sigue el orden que se VE (ordenado y filtrado), no el de carga: un punto añadido al final o
    // renumerado no puede colarse dentro de un rango que visualmente no lo incluye.
    const order = sortPoints(getFilteredPoints()).map((f) => state.points.indexOf(f)).filter((i) => i >= 0);
    const extendTo = (target) => {
      const range = rangeBetween(order, state.lastTouchedIdx, target);
      if (!range) return false;
      for (const i of range) state.selected.add(i);
      return true;
    };
    if (ev.shiftKey && extendTo(idx)) {
      // rango tomado de lo visible, así no entra un punto que el filtro esconde
    } else if (ev.shiftKey || ev.ctrlKey || ev.metaKey) {
      // Ctrl/Cmd (o Shift sin ancla) alterna la casilla del punto tocado.
      if (state.selected.has(idx)) state.selected.delete(idx);
      else state.selected.add(idx);
      state.lastTouchedIdx = idx;
    } else {
      state.lastTouchedIdx = idx;
    }
    state.focused = idx;
    refreshAll();
    // El llamador puede entregar la acción concreta (mira o paneo); esta función sigue siendo
    // la única que decide CUÁNDO mover el mapa junto con la selección suave.
    const move = ev.move || (ev.altKey
      ? (clickedIdx) => locateRow(clickedIdx)
      : (clickedIdx) => panIfOutsideView(clickedIdx));
    if (ev.altKey || plainClick) move(idx);
  }

  // Clic en un poste de red (cajón o Vista tabla): centra con zoom, sin tocar la selección.
  function focusNetworkPole(pole) {
    const view = map.getView();
    const xy = ol.proj.fromLonLat(pole.lonlat, view.getProjection());
    view.animate({ center: xy, zoom: Math.max(view.getZoom() || 0, 18), duration: 220 });
  }

  // Orden de la tabla del cajón (state.sortBy / state.sortDir). Un solo dueño: la Vista tabla
  // (R24) parte del mismo orden.
  function sortPoints(list) {
    return [...list].sort((a, b) => {
      const mul = state.sortDir === "asc" ? 1 : -1;
      if (state.sortBy === "codigo") {
        return getPointCode(a).localeCompare(getPointCode(b), "es", { numeric: true, sensitivity: "base" }) * mul;
      }
      if (state.sortBy === "zona") {
        const za = getPointZoneIds(a).join(",") || "zzz";
        const zb = getPointZoneIds(b).join(",") || "zzz";
        return za.localeCompare(zb, "es", { numeric: true, sensitivity: "base" }) * mul;
      }
      if (state.sortBy === "sup") {
        const sa = CAT.foldText(state.supervisors.get(getSupId(a))?.name || "");
        const sb = CAT.foldText(state.supervisors.get(getSupId(b))?.name || "");
        return sa.localeCompare(sb, "es", { numeric: true }) * mul;
      }
      if (state.sortBy === "estado") {
        const ea = state.statuses.get(a.get("estadoEjec") || "pendiente")?.name || "";
        const eb = state.statuses.get(b.get("estadoEjec") || "pendiente")?.name || "";
        return ea.localeCompare(eb, "es", { numeric: true, sensitivity: "base" }) * mul;
      }
      if (state.sortBy === "equipo") {
        const da = String(a.get("gnatMeta")?.deviceDisplay || "");
        const db = String(b.get("gnatMeta")?.deviceDisplay || "");
        return da.localeCompare(db, "es", { numeric: true, sensitivity: "base" }) * mul;
      }
      if (state.sortBy === "dist") {
        // -1 = sin dato, así los puntos sin medir quedan juntos en un extremo.
        const qa = Number(a.get("gnatMeta")?.distMeters ?? -1);
        const qb = Number(b.get("gnatMeta")?.distMeters ?? -1);
        return (qa - qb) * mul;
      }
      if (state.sortBy === "coci") {
        const ca = String(a.get("gnatMeta")?.coci3f || "");
        const cb = String(b.get("gnatMeta")?.coci3f || "");
        return ca.localeCompare(cb, "es", { numeric: true, sensitivity: "base" }) * mul;
      }
      const na = Number(a.get("numero")) || 0;
      const nb = Number(b.get("numero")) || 0;
      if (na !== nb) return (na - nb) * mul;
      return String(a.get("rolPT") || "").localeCompare(String(b.get("rolPT") || ""), "es", { numeric: true }) * mul;
    });
  }

  function renderTable() {
    pruneSelection();
    updateReviewBadge();
    const visible = getFilteredPoints();
    // Mostrar notita roja compacta si hubo códigos pegados en el buscador que no existen en la tabla
    if (state.lastSearchMissing.length > 0 && state.search.trim()) {
      searchMissingNote.classList.remove("hidden");
      searchMissingNote.replaceChildren();
      const shown = state.lastSearchMissing.slice(0, 6).join(", ") + (state.lastSearchMissing.length > 6 ? ` (+${state.lastSearchMissing.length - 6})` : "");
      el("span", "", `No encontrados (${state.lastSearchMissing.length}): ${shown}`, searchMissingNote);
      const bClr = el("button", "sync-cancel", "×", searchMissingNote);
      labelBtn(bClr, "Limpiar búsqueda");
      bClr.onclick = () => { searchInput.value = ""; state.search = ""; state.lastSearchMissing = []; refreshAll(); };
    } else {
      searchMissingNote.replaceChildren();
      searchMissingNote.classList.add("hidden");
    }
    const hasFilter = state.columnFilters.has("tipo") || state.columnFilters.has("zona") || Boolean(state.search.trim());
    // El número cuenta PUNTOS (postes y aperturas de la tabla) sobre los que actuaría el análisis: los
    // seleccionados o, sin selección y con filtro, los visibles. Se dice cuál de los dos es.
    const mtScope = state.selected.size > 0
      ? `${state.selected.size} seleccionado${state.selected.size === 1 ? "" : "s"}`
      : (hasFilter && visible.length > 0 ? `${visible.length} visible${visible.length === 1 ? "" : "s"}` : "");
    setBtn(btnAnalysisMt, "zap", mtScope ? `Análisis MT · ${mtScope}` : "Análisis MT", 14, true);
    labelBtn(btnAnalysisMt, `Análisis MT${mtScope ? ` (${mtScope})` : ""}: analizar la red MT, sincronizar con GNAT o limpiar tramos`);
    fitTopbar();
    const multiSup = isMultiSupActive();
    const focusedFeat = state.points[state.focused];
    const linkedPeerSet = new Set(
      focusedFeat
        ? (focusedFeat.get("tipo") === "APERTURA"
            ? getLinkedPostesForOpening(focusedFeat)
            : getLinkedOpeningsForPoste(focusedFeat))
        : []
    );

    // S18: el orden del proyecto manda, y lo que está oculto no se renderiza. Sin este
    // filtro las nueve columnas sumaban más ancho que la tabla y la única elástica
    // (Código) colapsaba a 0 px, que se veía como "borraste el código del poste".
    const columns = visibleTableColumns();
    // S25: en compacto la tabla ocupa todo el ancho para que Código absorba lo que antes
    // era un hueco a la derecha.
    table.style.width = state.compactTable ? "100%" : "";
    // El piso de ancho se calcula con las columnas visibles: sumar una columna ensancha
    // la tabla y aparece el desplazamiento horizontal, en vez de aplastar el código.
    table.style.minWidth = `${tableMinWidth(columns)}px`;
    // El ancho vive en la lista: con table-layout:fixed el <colgroup> manda para el
    // encabezado y para el cuerpo por igual, así no hay dos verdades sobre el ancho.
    colgroup.replaceChildren();
    for (const col of columns) {
      const c = doc.createElement("col");
      if (col.width) c.style.width = col.width;
      colgroup.appendChild(c);
    }
    thead.replaceChildren();
    const trh = el("tr", "", null, thead);
    let checkAll = null;
    for (const col of columns) {
      const th = el("th", col.numeric ? "num-col" : "", null, trh);
      if (col.id === "check") {
        checkAll = el("input", "", null, th);
        continue;
      }
      if (col.label) th.appendChild(doc.createTextNode(col.label));
      // La flecha ocupa su lugar siempre: si apareciera sólo al ordenar, la etiqueta
      // se correría de su columna al cambiar de criterio.
      const arrow = el("span", "sort-arrow", "", th);
      if (!col.sortKey) continue;
      arrow.textContent = state.sortBy === col.sortKey ? (state.sortDir === "asc" ? "▴" : "▾") : "";
      th.style.cursor = "pointer";
      th.style.userSelect = "none";
      th.title = "Clic para ordenar ascendente / descendente";
      th.onclick = () => {
        if (state.sortBy === col.sortKey) state.sortDir = state.sortDir === "asc" ? "desc" : "asc";
        else { state.sortBy = col.sortKey; state.sortDir = "asc"; }
        renderTable();
      };
      // S22: el autofiltro de columna se abre desde una flecha chica del encabezado o
      // con clic derecho. La flecha de orden sigue igual; ésta sólo abre el filtro.
      const bFilter = el("button", "col-filter" + (state.columnFilters.has(col.id) ? " on" : ""), state.columnFilters.has(col.id) ? "▼" : "▾", th);
      bFilter.type = "button";
      labelBtn(bFilter, "Filtrar por esta columna (clic derecho también)");
      // S22: el filtro activo se ve en el encabezado, no sólo en el chip. La celda se
      // tiñe y la flecha se rellena: el chip puede desaparecer y el estado sigue visible.
      if (state.columnFilters.has(col.id)) {
        th.classList.add("col-filtered");
        bFilter.classList.add("on");
      }
      bFilter.onclick = (ev) => { ev.stopPropagation(); openColumnFilterPopover(bFilter, col); };
      th.oncontextmenu = (ev) => { ev.preventDefault(); openColumnFilterPopover(th, col); };
    }
    if (checkAll) {
      checkAll.type = "checkbox";
      checkAll.checked = visible.length > 0 && visible.every(f => state.selected.has(state.points.indexOf(f)));
      checkAll.indeterminate = !checkAll.checked && visible.some(f => state.selected.has(state.points.indexOf(f)));
      checkAll.onchange = () => {
        for (const f of visible) {
          const idx = state.points.indexOf(f);
          if (checkAll.checked) state.selected.add(idx);
          else state.selected.delete(idx);
        }
        renderTable();
        rebuildOverlayLayers();
      };
    }

    const sortedVisible = sortPoints(visible);
    const frag = doc.createDocumentFragment();
    if (state.points.length === 0) {
      const trEmpty = doc.createElement("tr");
      const tdEmpty = doc.createElement("td");
      tdEmpty.colSpan = columns.length;
      const box = el("div", "empty-state", null, tdEmpty);
      el("div", "empty-state-title", "Sin puntos en este proyecto", box);
      el("div", "empty-state-sub", "Pega una tabla directo desde Excel o importa un KMZ, JSON o CSV para comenzar.", box);
      const actRow = el("div", "empty-state-actions", null, box);
      const bImpTbl = el("button", "btn-primary", "", actRow);
      setBtn(bImpTbl, "filePlus", "Pegar tabla Excel", 13);
      bImpTbl.onclick = () => openPasteCodesModal();
      const bImpFile = el("button", "btn-outline", "", actRow);
      setBtn(bImpFile, "upload", "Abrir archivo", 13);
      bImpFile.onclick = () => hiddenFileInput.click();
      trEmpty.appendChild(tdEmpty);
      frag.appendChild(trEmpty);
    }
    for (let rowPos = 0; rowPos < sortedVisible.length; rowPos++) {
      const f = sortedVisible[rowPos];
      const idx = state.points.indexOf(f);
      const isSel = state.selected.has(idx);
      const isFoc = state.focused === idx;
      const isLinked = linkedPeerSet.has(f);
      const tr = doc.createElement("tr");
      tr.dataset.idx = String(idx);
      if (state.compactTable) tr.title = compactSummary(f);
      if (isSel) tr.classList.add("selected");
      if (isFoc) tr.classList.add("focused");
      else if (isLinked) tr.classList.add("linked-highlight");

      const pColor = getPointColor(f);

      const tdCb = doc.createElement("td");
      // El color del punto va como sombra interior de la primera celda: un border-left
      // en el <tr> corría 3 px todo el contenido del cuerpo respecto del encabezado,
      // que no lleva ese borde. Mismo acento visual, sin desplazar nada.
      tdCb.style.boxShadow = `inset 3px 0 0 ${pColor}`;
      const cb = doc.createElement("input");
      cb.type = "checkbox";
      cb.checked = isSel;
      cb.onclick = (ev) => {
        ev.stopPropagation();
        if (ev.shiftKey && state.lastCheckedPos >= 0 && state.lastCheckedPos < sortedVisible.length) {
          const lo = Math.min(state.lastCheckedPos, rowPos);
          const hi = Math.max(state.lastCheckedPos, rowPos);
          for (let k = lo; k <= hi; k++) {
            const kIdx = state.points.indexOf(sortedVisible[k]);
            if (cb.checked) state.selected.add(kIdx);
            else state.selected.delete(kIdx);
          }
          renderTable();
          rebuildOverlayLayers();
          return;
        }
        state.lastCheckedPos = rowPos;
      };
      cb.onchange = () => {
        if (cb.checked) state.selected.add(idx);
        else state.selected.delete(idx);
        state.lastCheckedPos = rowPos;
        renderTable();
        rebuildOverlayLayers();
      };
      tdCb.appendChild(cb);

      const tdN = doc.createElement("td");
      tdN.className = "num-cell";
      tdN.textContent = columnValues(f, "numero")[0];

      const tdCode = doc.createElement("td");
      const isAp = f.get("tipo") === "APERTURA";
      const syncSt = f.get("syncStatus") || "ok";
      const stObj = state.statuses.get(f.get("estadoEjec") || "pendiente");
      if (syncSt === "loading") {
        const sp = doc.createElement("span");
        sp.className = "sync-spin";
        sp.title = "Buscando en GNAT...";
        tdCode.appendChild(sp);
      } else if (syncSt === "not_found" || syncSt === "mismatch") {
        const nf = doc.createElement("span");
        nf.textContent = "⚠️ ";
        nf.title = f.get("syncNote") || "Inconsistencia o no encontrado en GNAT (abrir Detalles para revisar)";
        tdCode.appendChild(nf);
      } else if (stObj) {
        const sd = doc.createElement("span");
        sd.className = "status-dot";
        sd.style.background = stObj.color;
        sd.title = `Estado: ${stObj.name}`;
        tdCode.appendChild(sd);
      }
      const mainLine = doc.createElement("div");
      mainLine.style.cssText = "display:flex;align-items:center;gap:4px;min-width:0;";
      while (tdCode.firstChild) mainLine.appendChild(tdCode.firstChild);

      const codeSpan = doc.createElement("span");
      codeSpan.className = "code-mono";
      codeSpan.textContent = (isAp ? "✕ " : "") + columnValues(f, "codigo")[0];
      if (isAp) codeSpan.style.color = OPENING_COLOR;
      codeSpan.style.fontWeight = "600";
      // El chip de características conserva su tamaño y lo que se recorta es el código:
      // es el chip inline lo que da la lectura orgánica de la fila, no la tabla.
      codeSpan.style.minWidth = "0";
      codeSpan.style.overflow = "hidden";
      codeSpan.style.textOverflow = "ellipsis";
      codeSpan.style.whiteSpace = "nowrap";
      mainLine.appendChild(codeSpan);

      if (syncSt === "loading") {
        const bStop = doc.createElement("button");
        bStop.className = "sync-cancel";
        bStop.textContent = "×";
        bStop.title = "Cancelar búsqueda de este código";
        bStop.onclick = (ev) => { ev.stopPropagation(); f.set("syncStatus", "cancelled"); renderTable(); };
        mainLine.appendChild(bStop);
      }

      // Máximo 1 chip principal en la línea del código (Remate > Protección > EPT)
      const protObj = PROTECTION_TYPES.find(p => p.id && p.id === f.get("proteccionTipo"));
      const eptTxt = String(f.get("eptTipo") || "").trim();
      const eqType = String(f.get("tipoEquipo") || "").trim();
      if (f.get("esRemate")) {
        const rb = doc.createElement("span");
        rb.className = "remate-badge";
        rb.textContent = "Remate";
        mainLine.appendChild(rb);
      } else if (protObj) {
        const pb = doc.createElement("span");
        pb.className = "prot-badge" + (protObj.level === "BT" ? " bt" : "");
        pb.textContent = protObj.short;
        pb.title = protObj.label;
        mainLine.appendChild(pb);
      } else if (eptTxt || eqType) {
        const eq = doc.createElement("span");
        eq.className = "eq-badge";
        eq.textContent = eptTxt || eqType;
        mainLine.appendChild(eq);
      }
      // R23·T23d: centrar con zoom es una acción explícita y descubrible: aparece al pasar
      // el mouse por la fila. No toca la selección (detiene la propagación).
      const locate = doc.createElement("button");
      locate.type = "button";
      locate.className = "row-locate";
      const centeredHere = Boolean(state.viewReturn) && state.viewReturn.idx === idx && state.viewReturn.kind === "center";
      locate.title = centeredHere ? "Volver a la vista anterior (Alt+clic)" : "Centrar en el mapa (Alt+clic)";
      locate.setAttribute("aria-label", centeredHere ? "Volver a la vista anterior" : "Centrar en el mapa");
      locate.setAttribute("aria-pressed", centeredHere ? "true" : "false");
      locate.classList.toggle("active", centeredHere);
      locate.innerHTML = iconHtml("crosshair", 13);
      locate.onclick = (ev) => { ev.stopPropagation(); locateRow(idx); };
      locate.ondblclick = (ev) => ev.stopPropagation();
      mainLine.appendChild(locate);
      tdCode.appendChild(mainLine);

      // Sub-línea discreta para metadata secundaria (S/E, observaciones, color propio) sin truncar en "..."
      const sseeTxt = String(f.get("sseeCode") || "").trim();
      const obsArr = Array.isArray(f.get("observaciones")) ? f.get("observaciones") : [];
      const custCol = String(f.get("colorPersonalizado") || "").trim();
      // En compacta la S/E ya la dice el resumen de abajo: repetirla era el «SSEE SSEE …».
      if ((sseeTxt && !state.compactTable) || obsArr.length > 0 || isHex(custCol)) {
        const sub = doc.createElement("div");
        sub.className = "meta-sub-row";
        if (sseeTxt && !state.compactTable) {
          const sEl = doc.createElement("span");
          sEl.className = "code-mono";
          sEl.textContent = sseeTxt;
          sEl.title = sseeTxt;
          sub.appendChild(sEl);
        }
        if (obsArr.length > 0) {
          const oEl = doc.createElement("span");
          oEl.textContent = `${obsArr.length} obs.`;
          oEl.title = obsArr[obsArr.length - 1].text;
          sub.appendChild(oEl);
        }
        if (isHex(custCol)) {
          const cd = doc.createElement("span");
          cd.className = "color-ref-dot";
          cd.style.background = custCol;
          cd.title = `Color propio: ${custCol}`;
          sub.appendChild(cd);
        }
        tdCode.appendChild(sub);
      }
      tdCode.title = `${getPointCode(f)} ${f.get("accionPT") ? "· " + f.get("accionPT") : ""}`;

      // S25: en compacto el ancho sobrante no queda vacío: el resumen ocupa la celda de
      // código y la columna absorbe el espacio, así ensanchar el panel informa más.
      if (state.compactTable) {
        const sum = doc.createElement("span");
        sum.className = "compact-summary";
        sum.textContent = compactSummary(f);
        tdCode.appendChild(sum);
      }

      const tdZ = doc.createElement("td");
      const zids = columnValues(f, "zona");
      if (zids.length) {
        tdZ.appendChild(zonePillsEl(zids));
      } else {
        tdZ.textContent = "—";
        tdZ.style.color = "#64748B";
      }

      let tdS = null;
      if (multiSup) {
        tdS = doc.createElement("td");
        const sup = state.supervisors.get(getSupId(f)) || DEFAULT_SUPERVISORS[0];
        tdS.appendChild(supBadgeEl(sup.color, columnValues(f, "sup")[0]));
      }

      // Columnas opcionales: revelan la información que el código de poste ya trae
      // asociada. No reemplazan al chip inline del código, lo complementan (S17).
      const showCol = (id) => columns.some(c => c.id === id);

      let tdEstado = null;
      if (showCol("estado")) {
        tdEstado = doc.createElement("td");
        const stx = state.statuses.get(f.get("estadoEjec") || "pendiente");
        if (stx) {
          statusLabelInto(tdEstado, stx.name, stx.color);
        } else {
          tdEstado.textContent = "—";
        }
      }

      let tdEquipo = null;
      if (showCol("equipo")) {
        tdEquipo = doc.createElement("td");
        tdEquipo.textContent = String(f.get("gnatMeta")?.deviceDisplay || "—");
      }

      let tdDist = null;
      if (showCol("dist")) {
        tdDist = doc.createElement("td");
        tdDist.className = "num-cell";
        const dm = f.get("gnatMeta")?.distMeters;
        tdDist.textContent = Number.isFinite(dm) ? `${Math.round(dm)} m` : "—";
      }

      let tdCoci = null;
      if (showCol("coci")) {
        tdCoci = doc.createElement("td");
        tdCoci.className = "num-cell";
        tdCoci.textContent = String(f.get("gnatMeta")?.coci3f || "—");
      }

      // Las celdas entran en el orden de la lista de columnas: el encabezado y la fila
      // no pueden separarse porque los dos leen la misma definición (S16).
      const cellById = { check: tdCb, numero: tdN, codigo: tdCode, zona: tdZ, sup: tdS, estado: tdEstado, equipo: tdEquipo, dist: tdDist, coci: tdCoci };
      for (const col of columns) {
        const cell = cellById[col.id];
        if (!cell) continue;
        // Texto que la celda puede recortar con «…»: el valor completo queda en el title.
        if (!cell.title && cell.textContent.trim()) cell.title = cell.textContent.trim();
        tr.appendChild(cell);
      }

      // R23·T23c: con Shift/Ctrl el mousedown se cancela para que el navegador no arranque
      // una selección de texto que se solapa con la selección de filas. La selección en sí: onPointRowClick.
      tr.onmousedown = (ev) => {
        if (ev.target.closest && ev.target.closest("input, button")) return;
        if (ev.shiftKey || ev.ctrlKey || ev.metaKey) ev.preventDefault();
      };
      tr.onclick = (ev) => {
        // La acción se elige acá, pero la condición que la ejecuta vive en onPointRowClick:
        // cajón y Vista tabla comparten la misma selección suave y el mismo paneo.
        const move = ev.altKey ? () => locateRow(idx) : () => panIfOutsideView(idx);
        onPointRowClick(idx, { shiftKey: ev.shiftKey, ctrlKey: ev.ctrlKey, metaKey: ev.metaKey, altKey: ev.altKey, move });
      };
      tr.ondblclick = (ev) => { ev.stopPropagation(); openEditPointModal(idx); };
      tr.oncontextmenu = (ev) => {
        ev.preventDefault();
        if (!state.selected.has(idx)) {
          state.selected.clear();
          state.selected.add(idx);
          renderTable();
          rebuildOverlayLayers();
        }
        openContextMenu(ev.clientX, ev.clientY, idx);
      };
      frag.appendChild(tr);
    }
    // R12: mismo pipeline de búsqueda/filtros que las filas normales (getVisibleNetworkPoles).
    {
      const NET_TABLE_STEP = 500; // filas de postes de red por tramo; «Mostrar más» sube el límite
      const netKey = state.search + "|" + JSON.stringify([...state.columnFilters.keys()]);
      if (state.netTableKey !== netKey) { state.netTableKey = netKey; state.netTableLimit = NET_TABLE_STEP; }
      const NET_TABLE_MAX = state.netTableLimit || NET_TABLE_STEP;
      const allNet = getVisibleNetworkPoles();
      const interNodes = allNet.slice(0, NET_TABLE_MAX);
      if (allNet.length > NET_TABLE_MAX) {
        const trMore = doc.createElement("tr");
        const tdMore = doc.createElement("td");
        tdMore.colSpan = columns.length;
        tdMore.style.cssText = "padding:4px 8px;font-size:11px;color:#64748B;";
        tdMore.textContent = `Mostrando ${NET_TABLE_MAX} de ${allNet.length} postes de red. `;
        const bMore = el("button", "btn-outline", `Mostrar ${NET_TABLE_STEP} más`, tdMore);
        bMore.style.cssText = "padding:2px 6px;font-size:10px;margin-right:4px;";
        bMore.onclick = (ev) => { ev.stopPropagation(); state.netTableLimit = NET_TABLE_MAX + NET_TABLE_STEP; renderTable(); };
        const bAll = el("button", "btn-outline", "Mostrar todos", tdMore);
        bAll.style.cssText = "padding:2px 6px;font-size:10px;";
        bAll.onclick = (ev) => { ev.stopPropagation(); state.netTableLimit = allNet.length; renderTable(); };
        trMore.appendChild(tdMore);
        frag.appendChild(trMore);
      }
      if (interNodes.length > 0) {
        const trBar = doc.createElement("tr");
        trBar.style.background = "#EEF2FF";
        const tdBar = doc.createElement("td");
        tdBar.colSpan = columns.length;
        tdBar.style.cssText = "padding:4px 8px;font-size:11px;";
        const barWrap = el("div", "", null, tdBar);
        barWrap.style.cssText = "display:flex;align-items:center;justify-content:space-between;gap:6px;flex-wrap:wrap;";
        const allInterSel = interNodes.every(gn => state.selectedIntermedios.has(gn.code));
        const bSelAllInter = el("button", "btn-outline", allInterSel ? "Desmarcar postes de red" : `Marcar ${interNodes.length} postes de red`, barWrap);
        bSelAllInter.style.cssText = "padding:2px 6px;font-size:10px;white-space:nowrap;";
        bSelAllInter.onclick = (ev) => {
          ev.stopPropagation();
          if (allInterSel) interNodes.forEach(gn => state.selectedIntermedios.delete(gn.code));
          else interNodes.forEach(gn => state.selectedIntermedios.add(gn.code));
          renderTable();
        };
        const selInterCount = interNodes.filter(gn => state.selectedIntermedios.has(gn.code)).length;
        if (selInterCount > 0) {
          const bProm = el("button", "btn-primary", `+ Agregar ${selInterCount} al PT`, barWrap);
          bProm.style.cssText = "padding:2px 8px;font-size:10px;";
          bProm.onclick = (ev) => {
            ev.stopPropagation();
            for (const gn of interNodes) {
              if (!state.selectedIntermedios.has(gn.code)) continue;
              upsertPointOnMap({ codigo: gn.code, lonlat: gn.lonlat, tipo: "PUNTO", bloqueId: "D", bloques: ["D"], esIntermedio: true, sseeCode: gn.sseeCode || "", origin: "gnat" });
              state.selectedIntermedios.delete(gn.code);
            }
            markDirty();
            refreshAll();
            showToast(`${selInterCount} poste(s) intermedio(s) agregados a la tabla del PT.`);
          };
        }
        trBar.appendChild(tdBar);
        frag.appendChild(trBar);
      }
      for (let gi = 0; gi < interNodes.length; gi++) {
        const gn = interNodes[gi];
        const tr = doc.createElement("tr");
        tr.style.background = state.selectedIntermedios.has(gn.code) ? "#E0E7FF" : "#F8FAFC";
        const tdCb = doc.createElement("td");
        const cbI = doc.createElement("input");
        cbI.type = "checkbox";
        cbI.checked = state.selectedIntermedios.has(gn.code);
        cbI.onclick = (ev) => ev.stopPropagation();
        cbI.onchange = () => {
          if (cbI.checked) state.selectedIntermedios.add(gn.code);
          else state.selectedIntermedios.delete(gn.code);
          renderTable();
        };
        tdCb.appendChild(cbI);
        tr.appendChild(tdCb);

        const tdN = doc.createElement("td");
        tdN.className = "num-cell";
        tdN.textContent = `G${gi + 1}`;
        tr.appendChild(tdN);

        const tdCode = doc.createElement("td");
        const sp = doc.createElement("span");
        sp.textContent = gn.code;
        sp.style.fontWeight = "600";
        sp.style.color = "#475569";
        sp.title = gn.code;
        tdCode.appendChild(sp);
        const ib = doc.createElement("span");
        ib.className = "inter-badge";
        ib.textContent = gn.origen === "precarga" ? "Precarga" : "Intermedio";
        tdCode.appendChild(ib);
        if (gn.sseeCode) {
          const sb = doc.createElement("span");
          sb.className = "ssee-badge";
          sb.textContent = gn.sseeCode;
          tdCode.appendChild(sb);
        }
        tr.appendChild(tdCode);

        const tdZ = doc.createElement("td");
        tdZ.textContent = gn.coci3f ? `${gn.coci3f} kA` : "MT";
        tdZ.style.fontSize = "11px";
        tdZ.style.color = "#64748B";
        tr.appendChild(tdZ);

        if (multiSup) {
          const tdS = doc.createElement("td");
          tr.appendChild(tdS);
        }
        tr.onclick = () => focusNetworkPole(gn);
        frag.appendChild(tr);
      }
    }
    tbody.replaceChildren(frag);

    const pos = visible.findIndex(f => state.points.indexOf(f) === state.focused);
    stepLabel.textContent = visible.length ? `${pos >= 0 ? pos + 1 : 0}/${visible.length}` : "0/0";
    btnPrev.disabled = btnNext.disabled = visible.length === 0;
    renderContextActionBar();
    scheduleTableViewRefresh(); // R24: la Vista tabla sigue a los datos (con throttle)
  }

  function renderContextActionBar() {
    ctxBar.replaceChildren();
    if (state.selected.size === 0) {
      ctxBar.classList.add("hidden");
      return;
    }
    ctxBar.classList.remove("hidden");
    el("span", "", `${state.selected.size} sel.`, ctxBar).style.fontWeight = "700";

    const btnZone = el("button", "", "", ctxBar);
    setBtn(btnZone, "layers", "Asignar zona", 12, true);
    btnZone.onclick = (ev) => openAssignZonePopover(ev.currentTarget);

    const btnSt = el("button", "", "", ctxBar);
    setBtn(btnSt, "flag", "Estado", 12, true);
    btnSt.onclick = (ev) => openAssignStatusPopover(ev.currentTarget);

    const btnLink = el("button", "", "", ctxBar);
    setBtn(btnLink, "link", "Vincular apertura", 12);
    btnLink.onclick = () => startLinkOpeningMode(selectedVisibleIndices());

    const btnMore = el("button", "", "", ctxBar);
    setBtn(btnMore, "", "Más", 12, true);
    btnMore.onclick = (ev) => {
      const r = ev.currentTarget.getBoundingClientRect();
      openSelectionMorePopover(r.left, r.top - 8, ev.currentTarget);
    };

    const btnClear = el("button", "", "", ctxBar);
    setBtn(btnClear, "x", "Limpiar selección", 12);
    btnClear.onclick = () => { state.selected.clear(); refreshAll(); };
  }

  function refreshAll() {
    renderFilterControls();
    renderCatalogBlock();
    renderTable();
    scheduleTableViewRefresh();
    rebuildOverlayLayers();
    renderLegend();
  }

  // ===== R24 vista-tabla: inicio =====
  // R24 — «Vista tabla»: una vista grande, editable sólo por la puerta de escritura applyTableEdits (R26), con
  // Tabulator montado dentro del Shadow DOM de la app. Las filas salen de la misma fuente que el
  // cajón (getFilteredPoints + getVisibleNetworkPoles, en el mismo orden: sortPoints) y los
  // valores/colores de las funciones dueñas de table-core (columnValues, getPointColor): acá no
  // se recalcula ninguna regla. El clic de fila es el del cajón (onPointRowClick). Los filtros y
  // la búsqueda son los de la app: Tabulator no filtra.
  const TV = window.__C_TABLE_VIEW;
  const TE = window.__C_TABLE_EDIT;
  const TV_REFRESH_MS = 250;
  // Teclas que en Tabulator abren un editor o escriben: sobre una columna sin editor, Enter
  // lanza una excepción (spike R24), así que la vista las intercepta antes de que lleguen, salvo
  // dentro de un editor abierto (se abre con doble clic). Supr/Retroceso borran el rango (R26 S4) y Ctrl+V
  // pega, pero sólo por la puerta de escritura (applyTableEdits), nunca por los métodos de Tabulator.
  const TV_BLOCKED_KEYS = new Set(["Enter", "F2", "Delete", "Backspace"]);

  function tvBuildRows() {
    const order = new Map();
    state.points.forEach((f, i) => order.set(f, i));
    const items = [...sortPoints(getFilteredPoints()), ...getVisibleNetworkPoles().map(networkPoleRow)];
    return TV.buildRows(items, {
      columnValues,
      getPointColor,
      indexOf: (f) => order.get(f),
      zoneMeta: (id) => state.zones.get(id),
      supMeta: (f) => state.supervisors.get(getSupId(f)) || DEFAULT_SUPERVISORS[0],
      statusMeta: (f) => state.statuses.get(f.get("estadoEjec") || "pendiente"),
      provenanceOf: (f) => {
        const out = {};
        const meta = f.get("fieldMeta") || {};
        for (const col of tvMarkable()) {
          const mark = REVIEW.provenanceMark(meta[TE.COLUMN_FIELD[col] || col]);
          if (mark) out[col] = mark;
        }
        return out;
      }
    });
  }

  // Columnas con marca de procedencia: las que la política deja editar (las derivadas y las de GNAT de sólo lectura no la llevan).
  const tvMarkable = () => visibleTableColumns().map((c) => c.id).filter((id) => TE.canEdit(id));

  // Tabulator pertenece a la ventana superior, no al iframe del mapa. Sus formatters deben
  // devolver nodos de esa misma ventana; uno del documento del iframe se monta vacío.
  const tvElement = (tag, className, text) => {
    const node = window.document.createElement(tag);
    if (className) node.className = className;
    if (text != null) node.textContent = text;
    return node;
  };
  const tvFormatters = {
    codigo: (cell) => {
      const d = cell.getData();
      const span = tvElement("span", "code-mono", (d.kind === "apertura" ? "✕ " : "") + d.codigo);
      span.style.fontWeight = "600";
      if (d.kind === "apertura") span.style.color = OPENING_COLOR;
      if (d.kind === "red") span.style.color = "#475569";
      return span;
    },
    zona: (cell) => {
      const d = cell.getData();
      if (!d.zonas.length) {
        const dash = tvElement("span", "", "—");
        dash.style.color = "#64748B";
        return dash;
      }
      const wrap = tvElement("div", "zone-pill-wrap");
      for (const z of d.zonas) {
        const pill = tvElement("span", "zone-pill", z.id);
        const color = z.color || HIGH_CONTRAST_PALETTE[0];
        pill.style.background = hexToRgba(color, 0.16);
        pill.style.color = "#0F172A";
        pill.style.border = "1px solid " + color;
        pill.title = z.name || z.id;
        wrap.appendChild(pill);
      }
      return wrap;
    },
    sup: (cell) => {
      const d = cell.getData();
      if (!d.sup) return "";
      const badge = tvElement("span", "sup-badge", d.sup);
      badge.style.background = d.supColor;
      badge.style.color = contrastText(d.supColor);
      return badge;
    },
    estado: (cell) => {
      const d = cell.getData();
      if (!d.estado) return "";
      const box = tvElement("span");
      const dot = tvElement("span", "status-dot");
      dot.style.background = d.estadoColor;
      box.append(dot, window.document.createTextNode(d.estado));
      return box;
    }
  };

  function tvSyncFocus() {
    const tv = tableView;
    if (!tv || !tv.built) return;
    const key = state.focused >= 0 ? TV.pointKey(state.focused) : null;
    if (key === tv.focusedKey) return;
    const mark = (k, on) => {
      if (!k) return;
      const row = tv.table.getRow(k);
      const node = row && row.getElement();
      if (node) node.classList.toggle("tv-focused", on);
    };
    mark(tv.focusedKey, false);
    tv.focusedKey = key;
    mark(key, true);
  }

  const tvCatalogs = () => ({
    zones: [...state.zones].map(([id, z]) => ({ id, name: z.name })),
    supervisors: [...state.supervisors].map(([id, sp]) => ({ id, name: sp.name, initials: sp.initials })),
    statuses: [...state.statuses].map(([id, st]) => ({ id, name: st.name }))
  });
  const tvColumns = () => TV.buildColumns(visibleTableColumns(), tvFormatters, TE.columnSpecs(visibleTableColumns().map((c) => c.id), tvCatalogs), new Set(tvMarkable()));

  function tvColumnsKey() {
    return visibleTableColumns().map((c) => c.id).join(",");
  }

  function refreshTableView() {
    const tv = tableView;
    if (!tv || !tv.built) return;
    const rows = tvBuildRows();
    const sig = TV.rowsSignature(rows);
    const colsKey = tvColumnsKey();
    if (colsKey !== tv.colsKey) {
      tv.colsKey = colsKey;
      tv.table.setColumns(tvColumns());
    }
    if (sig !== tv.signature) {
      tv.signature = sig;
      tv.table.replaceData(rows);
      tv.count.textContent = `${rows.length} filas`;
    }
    tvSyncFocus();
  }

  // Refresco con throttle: renderTable lo llama en cada repintado (también un clic de fila).
  function scheduleTableViewRefresh() {
    if (!tableView || tableView.timer) return;
    tableView.timer = window.setTimeout(() => {
      if (!tableView) return;
      tableView.timer = null;
      refreshTableView();
    }, TV_REFRESH_MS);
  }

  // La vista ocupa ≈ 80 % del área libre del mapa (a la izquierda del cajón): margen del 10 %.
  function layoutTableView(area) {
    tvArea = area;
    if (!tableView || !area) return;
    const mx = Math.round((area.right - area.left) * 0.1);
    const my = Math.round((area.bottom - area.top) * 0.1);
    const p = tableView.panel.style;
    p.left = `${Math.round(area.left) + mx}px`;
    p.right = `${Math.round(w.innerWidth - area.right) + mx}px`;
    p.top = `${Math.round(area.top) + my}px`;
    p.bottom = `${Math.round(w.innerHeight - area.bottom) + my}px`;
  }

  function tvRowClick(d, ev) {
    if (d.kind === "red") {
      const pole = getNetworkPoles().find((p) => p.code === d.codigo);
      if (pole) focusNetworkPole(pole);
      return;
    }
    // Shift/Ctrl pertenecen a la selección de rango de la vista: sólo Alt (centrar) se traslada.
    const altKey = Boolean(ev && ev.altKey);
    onPointRowClick(d.idx, { altKey, move: altKey ? locateRow : panIfOutsideView });
  }

  function setTableViewButton(on) {
    btnTableView.classList.toggle("active-pill", on);
    btnTableView.setAttribute("aria-pressed", on ? "true" : "false");
  }

  function openTableView() {
    if (tableView) return;
    if (!TV || typeof window.Tabulator !== "function") {
      showToast("La Vista tabla no está disponible: falta la biblioteca.", true);
      return;
    }
    const panel = el("section", "tv-panel");
    panel.setAttribute("role", "dialog");
    panel.setAttribute("aria-label", "Vista tabla");
    const head = el("div", "tv-head", null, panel);
    el("span", "tv-title", "Vista tabla", head);
    const count = el("span", "tv-count", "", head);
    el("span", "tv-hint", "Doble clic edita las celdas sin candado · arrastrá para elegir un rango · Ctrl+C copia · Ctrl+V pega con vista previa · Supr borra · el cuadro de la esquina del rango rellena · Ctrl+Z deshace · clic derecho en una celda: su historial · Esc cierra", head);
    const bHist = el("button", "btn-outline tv-hist", "", head);
    setBtn(bHist, "note", "Historial", 12);
    bHist.title = "Historial: quién cambió qué y cuándo, con filtros y motivo editable";
    bHist.onclick = () => openHistoryPanel({});
    const bClose = el("button", "icon-btn tv-close", "", head);
    setBtn(bClose, "x", "", 14);
    bClose.title = "Cerrar la vista tabla (Esc)";
    bClose.setAttribute("aria-label", "Cerrar la vista tabla");
    const styleNode = el("style", "", null, panel);
    styleNode.textContent = window.__C_TABULATOR_CSS || "";
    const body = el("div", "tv-body", null, panel);
    // Tabulator valida el contenedor con `instanceof HTMLElement` de SU ventana (la de arriba): un div creado con el
    // documento del iframe del mapa falla con «Invalid element provided». Se crea con el documento de arriba y se
    // adopta dentro del shadow root.
    const holder = window.document.createElement("div");
    holder.className = "tv-holder";
    body.appendChild(holder);
    panel.addEventListener("keydown", (ev) => {
      if (ev.target && /^(INPUT|SELECT|TEXTAREA)$/.test(ev.target.tagName)) return; // escribiendo en un editor
      const blockedCombo = (ev.ctrlKey || ev.metaKey) && ev.key.toLowerCase() === "x";
      if (TV_BLOCKED_KEYS.has(ev.key) || blockedCombo) {
        ev.stopPropagation();
        ev.preventDefault();
        if (ev.key === "Delete" || ev.key === "Backspace") tvClearRange();
      }
    }, true);
    panel.addEventListener("paste", (ev) => {
      if (ev.target && /^(INPUT|SELECT|TEXTAREA)$/.test(ev.target.tagName)) return; // pegando dentro de un editor
      ev.preventDefault();
      ev.stopPropagation();
      tvPaste(ev.clipboardData ? ev.clipboardData.getData("text/plain") : "");
    }, true);
    bClose.onclick = () => closeTableView();

    const rows = tvBuildRows();
    const tv = { panel, table: null, count, built: false, timer: null, signature: TV.rowsSignature(rows), colsKey: tvColumnsKey(), focusedKey: null };
    tableView = tv;
    // Capa de la pila (R27): Esc la cierra cuando es la superior; un clic afuera no (es un panel, no un menú).
    openLayer({ kind: "table", transient: false, contains: (path) => path.includes(panel), close: teardownTableView });
    count.textContent = `${rows.length} filas`;
    tv.table = new window.Tabulator(holder, {
      data: rows,
      index: "key",
      columns: tvColumns(),
      editTriggerEvent: "dblclick",
      height: "100%",
      layout: "fitColumns",
      placeholder: "Sin filas con los filtros actuales",
      movableColumns: false,
      selectableRange: 1,
      selectableRangeColumns: false,
      selectableRangeRows: false,
      selectableRangeClearCells: false,
      selectableRangeFill: false,
      clipboard: "copy",
      clipboardCopyRowRange: "range",
      clipboardCopyConfig: { columnHeaders: false, rowHeaders: false },
      popupContainer: panel,
      rowFormatter: (row) => {
        const d = row.getData();
        const node = row.getElement();
        node.classList.toggle("tv-focused", Boolean(tableView) && d.key === tableView.focusedKey);
        const first = node.firstElementChild;
        if (first && d.color) first.style.boxShadow = `inset 3px 0 0 ${d.color}`;
      },
    });
    // El constructor ya devolvió una instancia funcional: el callback tableBuilt de opciones
    // no se emite en esta versión de Tabulator, y dejaría built en falso para siempre.
    tv.built = true;
    tv.table.on("rowClick", (ev, row) => tvRowClick(row.getData(), ev));
    tv.table.on("cellEdited", (cell) => tvCellEdited(cell));
    tv.table.on("cellContext", (ev, cell) => tvCellContext(ev, cell));
    tvInitFillHandle(tv, body);
    tvSyncFocus();
    refreshTableView();
    setTableViewButton(true);
    syncLayoutToMapViewport();
    layoutTableView(tvArea);
  }

  function closeTableView() {
    const layer = layerOf("table");
    if (layer) closeLayer(layer);
  }

  function teardownTableView() {
    const tv = tableView;
    if (!tv) return;
    tableView = null; // primero: un refresco pendiente ya no encuentra la vista
    if (tv.timer) w.clearTimeout(tv.timer);
    try { tv.table.destroy(); } catch (_) { /* una instancia a medio construir no debe impedir cerrar */ }
    tv.panel.remove();
    setTableViewButton(false);
  }

  function toggleTableView() {
    if (tableView) closeTableView();
    else openTableView();
  }

  btnTableView.onclick = toggleTableView;
  // ===== R24 vista-tabla: fin =====

  // ===== R26 S5-S6 historial visible y «Por revisar»: inicio =====
  // Las reglas viven en review-core (marca, filas, umbral, filtro) y history-core (entrada, motivo); acá sólo se lee el
  // almacén y se aplican las acciones con los dueños de siempre (setCoordinate, markFields, beginHistory, pushUndoSnapshot).
  const HIST_PAGE = 200;
  const REVIEW_PAGE = 200;

  // Una ventana con cambios sin guardar (p. ej. la ficha) no se reemplaza en silencio.
  function modalBlockedByUnsaved() {
    if (modalIsOpen() && modalHasUnsavedChanges()) {
      showToast("Hay cambios sin guardar en la ventana abierta: guardalos o cancelá antes de abrir esta.", true);
      return true;
    }
    return false;
  }

  function openModalCard(title, width) {
    openModalLayer();
    const card = el("div", "modal-card", null, modalBackdrop);
    card.__noGuard = true; // sus campos son filtros y umbrales, no datos por guardar
    card.style.width = width;
    const head = el("div", "modal-head", null, card);
    el("h2", "", title, head);
    const bClose = el("button", "btn-outline", "Cerrar", head);
    bClose.onclick = closeModal;
    const body = el("div", "modal-body", null, card);
    return { card, body };
  }

  // pre: { pointId, pointCode, field } = filtros iniciales (el panel abre ya filtrado).
  function openHistoryPanel(pre = {}) {
    if (modalBlockedByUnsaved()) return;
    const { card, body } = openModalCard("Historial", "min(1040px, 96vw)");
    card.classList.add("hist-panel");
    const st = { pointId: pre.pointId || "", pointCode: pre.pointCode || "", rows: [], last: null, done: false, seq: 0, loading: false };
    const bar = el("div", "hist-filters", null, body);
    const lab = (text) => el("label", "", text, bar);
    const addOpt = (sel, value, text) => { const o = el("option", "", text, sel); o.value = value; };
    const selField = el("select", "hist-f-field", null, lab("Campo"));
    addOpt(selField, "", "Todos");
    for (const [k, v] of Object.entries(REVIEW.FIELD_LABELS)) addOpt(selField, k, v);
    if (pre.field && !(pre.field in REVIEW.FIELD_LABELS)) addOpt(selField, pre.field, pre.field);
    selField.value = pre.field || "";
    const inFrom = el("input", "hist-f-from", null, lab("Desde (DD-MM-AAAA)"));
    inFrom.placeholder = "DD-MM-AAAA";
    inFrom.size = 10;
    const inTo = el("input", "hist-f-to", null, lab("Hasta (DD-MM-AAAA)"));
    inTo.placeholder = "DD-MM-AAAA";
    inTo.size = 10;
    const selOrigin = el("select", "hist-f-origin", null, lab("Origen"));
    addOpt(selOrigin, "", "Todos");
    for (const o of HIST.ORIGINS) addOpt(selOrigin, o, REVIEW.originLabel(o));
    const chip = el("span", "hist-chip", null, bar);
    const err = el("div", "hist-error", null, body);
    err.style.cssText = "color:var(--danger);font-size:12px;min-height:0;";
    const tableWrap = el("div", "hist-wrap", null, body);
    const foot = el("div", "hist-foot", null, body);
    foot.style.cssText = "display:flex;gap:10px;align-items:center;padding-top:8px;font-size:12px;color:var(--text-secondary);";

    const render = () => {
      chip.replaceChildren();
      if (st.pointId) {
        el("span", "active-pill", "Punto: " + (st.pointCode || st.pointId), chip);
        const bx = el("button", "btn-outline hist-unpoint", "Quitar", chip);
        bx.onclick = () => { st.pointId = ""; st.pointCode = ""; load(true); };
      }
      tableWrap.replaceChildren();
      if (!st.rows.length) {
        el("div", "hist-empty", st.loading ? "Leyendo el historial…" : "Sin cambios registrados con estos filtros.", tableWrap).style.cssText = "padding:14px 4px;color:var(--text-secondary);";
      } else {
        const table = el("table", "hist-table", null, tableWrap);
        const trh = el("tr", "", null, el("thead", "", null, table));
        for (const h of ["Fecha", "Punto", "Campo", "Antes → después", "Origen", "Acción", "Lote", "Motivo"]) el("th", "", h, trh);
        const tb = el("tbody", "", null, table);
        for (const e of st.rows) {
          const tr = el("tr", "hist-row", null, tb);
          tr.setAttribute("data-id", e.id);
          el("td", "hist-date", HIST.formatDate(e.at), tr);
          el("td", "code-mono", e.pointCode || "—", tr);
          el("td", "", REVIEW.fieldLabel(e.field), tr);
          el("td", "hist-change", REVIEW.formatValue(e.before) + " → " + REVIEW.formatValue(e.after), tr);
          el("td", "", REVIEW.originLabel(e.origin), tr);
          el("td", "", e.action || "", tr);
          const tdB = el("td", "", REVIEW.batchLabel(e.batchId), tr);
          tdB.title = e.batchId || "";
          const inp = el("input", "hist-reason", null, el("td", "", null, tr));
          inp.value = e.reason || "";
          inp.placeholder = "Motivo…";
          inp.maxLength = 300;
          inp.onchange = () => {
            dbSetHistoryReason(e.id, inp.value)
              .then(() => { e.reason = inp.value.trim(); showToast("Motivo guardado."); })
              .catch((error) => showToast("No se pudo guardar el motivo: " + (error && error.message || error), true));
          };
        }
      }
      foot.replaceChildren();
      el("span", "", `Mostrando ${st.rows.length} entrada(s)${st.done ? "" : " · hay más"}`, foot);
      if (!st.done && st.rows.length) {
        const more = el("button", "btn-outline hist-more", "Mostrar más", foot);
        more.disabled = st.loading;
        more.onclick = () => load(false);
      }
    };

    const load = async (reset) => {
      const b = REVIEW.dateBounds(inFrom.value, inTo.value);
      err.textContent = b.error || "";
      if (b.error) return;
      st.filter = reset || !st.filter ? { pointId: st.pointId, field: selField.value, origin: selOrigin.value, fromMs: b.fromMs, toMs: b.toMs } : st.filter;
      if (reset) { st.rows = []; st.last = null; st.done = false; }
      const seq = ++st.seq;
      st.loading = true;
      render();
      try {
        const page = await dbQueryHistory(st.filter, { limit: HIST_PAGE, after: st.last });
        if (seq !== st.seq) return;
        st.rows.push(...page.entries);
        st.last = page.lastKey;
        st.done = page.done;
      } catch (error) {
        err.textContent = "No se pudo leer el historial: " + (error && error.message || error);
        st.done = true;
      }
      st.loading = false;
      render();
    };
    for (const control of [selField, selOrigin, inFrom, inTo]) control.onchange = () => load(true);
    for (const control of [inFrom, inTo]) control.onkeydown = (ev) => { if (ev.code === "Enter") load(true); };
    load(true);
  }

  // Clic derecho en una celda de la Vista tabla: «¿esto cuándo cambió?» abre el historial ya filtrado por punto y campo.
  function tvCellContext(ev, cell) {
    const d = cell.getData();
    if (!d || d.kind === "red" || !(d.idx >= 0)) return;
    const f = state.points[d.idx];
    if (!f) return;
    ev.preventDefault();
    const col = cell.getField();
    const field = tvMarkable().includes(col) ? (TE.COLUMN_FIELD[col] || col) : "";
    const pointId = String(f.get("id"));
    const pointCode = getPointCode(f);
    showPopoverAt(ev.clientX, ev.clientY, (pop) => {
      el("div", "pop-title", `${pointCode} · ${cell.getColumn().getDefinition().title || col}`, pop);
      if (field) {
        const b = el("button", "pop-item tv-ctx-history", "🕘 Ver historial de este dato", pop);
        b.onclick = () => { closePopover(); openHistoryPanel({ pointId, pointCode, field }); };
      }
      const b2 = el("button", "pop-item", "🕘 Historial de este punto", pop);
      b2.onclick = () => { closePopover(); openHistoryPanel({ pointId, pointCode }); };
    });
  }

  // ----- «Por revisar» -----
  let reviewBadgeCount = -1;

  function reviewPoints() {
    return state.points.map((f, i) => {
      const gm = f.get("gnatMeta") || {};
      return { idx: i, id: String(f.get("id")), code: getPointCode(f), discrepancy: gm.discrepancy || null, fieldDiscrepancies: Array.isArray(gm.fieldDiscrepancies) ? gm.fieldDiscrepancies : [] };
    });
  }
  const reviewRows = () => REVIEW.discrepancyRows(reviewPoints());

  function updateReviewBadge() {
    try {
      const n = reviewRows().length;
      if (n === reviewBadgeCount) return;
      reviewBadgeCount = n;
      setReviewBtn(n);
      btnReview.style.color = n ? "#B45309" : "";
      fitTopbar();
    } catch (_) { /* aún no está todo inicializado */ }
  }

  const reviewFeatureOf = (row) => {
    const f = state.points[row.idx];
    if (f && String(f.get("id")) === row.pointId) return f;
    return state.points.find((p) => String(p.get("id")) === row.pointId) || null;
  };

  // Una acción sobre N filas = UN paso de deshacer y UN lote de historial (el lote es una sola llamada). Devuelve cuántas aplicó.
  function reviewResolve(rows, mode, batch) {
    const accept = mode === "gnat";
    const work = [];
    for (const row of rows) {
      const f = reviewFeatureOf(row);
      if (f) work.push({ f, row });
    }
    if (!work.length) return 0;
    const feats = [...new Set(work.map((x) => x.f))];
    const fields = [...new Set(work.map((x) => (x.row.kind === "coordenada" ? "geometry" : x.row.field)))];
    const label = (accept ? "Aceptar GNAT" : "Mantener el mío") + " (Por revisar" + (batch ? ", en lote)" : ")");
    pushUndoSnapshot(label);
    const hist = beginHistory(feats, fields);
    const keep = [];
    let done = 0;
    const dropDiscrepancy = (f, row) => {
      const gm = { ...(f.get("gnatMeta") || {}) };
      if (row.kind === "coordenada") {
        gm.discrepancy = null;
        if (accept) gm.distMeters = 0;
      } else {
        gm.fieldDiscrepancies = (gm.fieldDiscrepancies || []).filter((x) => x.field !== row.field);
      }
      f.set("gnatMeta", gm);
    };
    for (const { f, row } of work) {
      if (row.kind === "coordenada") {
        if (accept) {
          const ll = row.gnatLonLat || (f.get("gnatMeta") || {}).gnatLonLat;
          if (!Array.isArray(ll) || ll.length !== 2) continue;
          setCoordinate(f, ll, "gnat");
        } else {
          keep.push({ f, field: "geometry", value: lonLatOf(f) });
        }
        dropDiscrepancy(f, row);
        f.set("coordConfirmed", true); // revisada: la sincronización ya no la mueve ni la vuelve a marcar
      } else {
        if (accept) {
          f.set(row.field, row.gnat);
        } else {
          markFields(f, [row.field], "user", { keptGnat: row.gnat });
          keep.push({ f, field: row.field, value: f.get(row.field) });
        }
        dropDiscrepancy(f, row);
      }
      done++;
    }
    if (!done) {
      state.undoStack.pop();
      return 0;
    }
    for (const f of feats) {
      const gm = f.get("gnatMeta") || {};
      if (!gm.discrepancy && !(gm.fieldDiscrepancies || []).length && f.get("syncStatus") === "mismatch") {
        f.set("syncNote", "");
        f.set("syncStatus", "ok");
      }
    }
    hist.commit({ origin: accept ? "gnat" : "user", action: (accept ? "Aceptar GNAT" : "Mantener el mío") + " (Por revisar)", batchId: HIST.batchId({ kind: batch ? "revisionlote" : "revision" }), keep });
    styleCache = new WeakMap();
    ensureVectorLayer();
    markDirty();
    refreshAll();
    return done;
  }

  function openReviewModal() {
    if (modalBlockedByUnsaved()) return;
    const { card, body } = openModalCard("Por revisar", "min(860px, 96vw)");
    card.classList.add("rev-panel");
    const st = { limit: REVIEW_PAGE };
    const sum = el("div", "rev-summary", null, body);
    sum.style.cssText = "font-weight:700;font-size:14px;padding-bottom:6px;";
    const batch = el("div", "rev-batch", null, body);
    batch.style.cssText = "display:flex;flex-wrap:wrap;gap:8px;align-items:center;padding:8px 0;border-bottom:1px solid var(--border);";
    el("span", "", "Aceptar GNAT si difiere menos de", batch);
    const inX = el("input", "rev-x", null, batch);
    inX.value = "3";
    inX.size = 3;
    inX.setAttribute("aria-label", "Umbral en metros");
    el("span", "", "m", batch);
    const cnt = el("span", "rev-batch-count", null, batch);
    cnt.style.cssText = "font-size:12px;color:var(--text-secondary);";
    const bBatch = el("button", "btn-primary rev-batch-apply", "Aceptar en lote", batch);
    const list = el("div", "rev-list", null, body);

    const afterAction = (n, what) => { showToast(n ? `${what}: ${n} discrepancia(s).` : "No se pudo aplicar.", !n); render(); };
    const render = () => {
      const rows = reviewRows();
      sum.textContent = rows.length ? `${rows.length} por revisar` : "Nada por revisar: tus datos y los de GNAT no tienen discrepancias pendientes.";
      const x = REVIEW.parseThreshold(inX.value);
      const sel = x === null ? [] : REVIEW.batchByThreshold(rows, x);
      const coordCount = rows.filter((r) => r.kind === "coordenada").length;
      cnt.textContent = x === null ? "Escribí un número de metros mayor que 0." : `Se aceptan ${sel.length} de ${coordCount} coordenadas.`;
      bBatch.disabled = sel.length === 0;
      bBatch.onclick = () => {
        const now = REVIEW.batchByThreshold(reviewRows(), REVIEW.parseThreshold(inX.value));
        afterAction(reviewResolve(now, "gnat", true), "Aceptado GNAT en lote");
      };
      list.replaceChildren();
      for (const r of rows.slice(0, st.limit)) {
        const row = el("div", "rev-row", null, list);
        row.setAttribute("data-rowkey", r.rowKey);
        row.style.cssText = "display:flex;flex-wrap:wrap;gap:8px;align-items:center;padding:6px 0;border-bottom:1px solid var(--border);";
        el("span", "code-mono rev-code", r.code, row).style.fontWeight = "700";
        const t = el("span", "rev-text", r.text, row);
        t.style.cssText = "flex:1;min-width:180px;";
        const bG = el("button", "btn-outline rev-accept", "Aceptar GNAT", row);
        bG.onclick = () => afterAction(reviewResolve([r], "gnat", false), "Aceptado GNAT");
        const bM = el("button", "btn-outline rev-keep", "Mantener el mío", row);
        bM.onclick = () => afterAction(reviewResolve([r], "mine", false), "Se mantiene lo tuyo");
        const bGo = el("button", "btn-outline rev-go", "Ir al punto", row);
        bGo.onclick = () => {
          const f = reviewFeatureOf(r);
          const i = f ? state.points.indexOf(f) : -1;
          if (i < 0) return;
          closeModal();
          navigateTo(i);
        };
      }
      if (rows.length > st.limit) {
        const more = el("button", "btn-outline rev-more", `Mostrar más (${rows.length - st.limit} restantes)`, list);
        more.onclick = () => { st.limit += REVIEW_PAGE; render(); };
      }
    };
    inX.oninput = render;
    render();
  }
  btnReview.onclick = openReviewModal;
  // ===== R26 S5-S6: fin =====

  // ===== R26 puerta de escritura: inicio =====
  // R26·S1-S3 — applyTableEdits es la ÚNICA puerta por la que la Vista tabla escribe datos. Qué se acepta lo
  // decide table-edit-core (política de campos, validación, catálogo, unicidad del código entre postes); acá
  // sólo se aplica con los escritores dueños (writeZone, writeSupervisor, writeStatus), con
  // UN paso de deshacer y UN lote de historial por llamada. Devuelve { applied, skipped: [{key, field, reason}] }.
  const TE_WRITERS = {
    numero: (f, v) => f.set("numero", v),
    codigo: (f, v) => f.set("codigo", v),
    codigoTerreno: (f, v) => f.set("codigoTerreno", v),
    colorPersonalizado: (f, v) => f.set("colorPersonalizado", v),
    bloqueId: (f, v) => writeZone(f, v, false),
    supervisorId: writeSupervisor,
    estadoEjec: writeStatus
  };
  const TE_HISTORY_FIELDS = { bloqueId: ["bloqueId", "bloques"] };

  function tableEditDeps(catalogsOverride) {
    let pointsCache = null;
    const featOf = (key) => {
      const m = /^p(\d+)$/.exec(String(key));
      return m ? state.points[Number(m[1])] || null : null;
    };
    return {
      rowOf: (key) => {
        if (String(key).startsWith("n")) return { kind: "red", idx: -1 };
        const f = featOf(key);
        if (!f) return null;
        const tipo = f.get("tipo") || "PUNTO";
        return { idx: Number(String(key).slice(1)), kind: tipo === "APERTURA" ? "apertura" : "punto", tipo, rolPT: String(f.get("rolPT") || "") };
      },
      catalogs: catalogsOverride ? () => catalogsOverride : tvCatalogs,
      normalizeCode: (raw) => buildCandidateSearchQueries(raw)[0] || "",
      points: () => pointsCache || (pointsCache = state.points.map((f, i) => ({ id: TV.pointKey(i), code: getPointCode(f), tipo: f.get("tipo") || "PUNTO" }))),
      describe: (key) => {
        const f = featOf(key);
        return f ? `«${getPointCode(f)}» (fila ${Number(String(key).slice(1)) + 1}, N° ${f.get("rolPT") || f.get("numero") || "—"})` : String(key);
      },
      currentValue: (key, field) => {
        const f = featOf(key);
        return f ? f.get(field) : "";
      }
    };
  }

  // opts.dryRun: sólo decide (vista previa de pegar/rellenar/borrar): no escribe, no deja deshacer ni historial.
  // opts.catalogs: catálogos simulados (entradas que el humano eligió crear y aún no existen).
  function applyTableEdits(changes, opts = {}) {
    const deps = tableEditDeps(opts.catalogs);
    const { accepted, skipped } = TE.plan(changes, deps);
    const applied = accepted.map((a) => ({ key: a.key, field: a.column, before: deps.currentValue(a.key, a.field), after: a.value }));
    if (opts.dryRun || !accepted.length) return { applied: opts.dryRun ? applied : [], skipped };
    const feats = [...new Set(accepted.map((a) => state.points[a.idx]))];
    const fields = [...new Set(accepted.flatMap((a) => TE_HISTORY_FIELDS[a.field] || [a.field]))];
    pushUndoSnapshot(accepted.length === 1 ? "Edición en la tabla" : `Edición en la tabla (${accepted.length} celdas)`);
    const hist = beginHistory(feats, fields);
    for (const a of accepted) TE_WRITERS[a.field](state.points[a.idx], a.value);
    hist.commit({ origin: "user", action: "Edición en la Vista tabla", batchId: HIST.batchId({ kind: "tabla" }) });
    styleCache = new WeakMap();
    markDirty();
    refreshAll();
    // Un código nuevo se vuelve a resolver contra GNAT en segundo plano (la misma cola que usa la ficha).
    const recoded = [...new Set(accepted.filter((a) => a.field === "codigo").map((a) => state.points[a.idx]))];
    if (recoded.length) enqueueGnatMetadataSync(recoded, true);
    return { applied, skipped };
  }

  // Cada celda editada pasa por la puerta; si la rechaza, la celda vuelve a su valor.
  function tvCellEdited(cell) {
    const tv = tableView;
    const res = applyTableEdits([{ key: cell.getData().key, field: cell.getField(), value: cell.getValue() }]);
    if (res.applied.length) {
      if (tv) { tv.signature = null; refreshTableView(); }
      return;
    }
    cell.restoreOldValue();
    const why = res.skipped[0] ? res.skipped[0].reason : "";
    if (why && why !== "sin cambio") showToast(`No se aplicó el cambio: ${why}`, true);
  }

  // ----- R26 S4 · pegar, rellenar y borrar: todo por la puerta (vista previa = applyTableEdits en dryRun) -----
  // La selección actual en el orden de la VISTA (orden de columna y filtro ya aplicados): se pega por identidad de fila.
  function tvSelection() {
    const tv = tableView;
    if (!tv || !tv.built) return null;
    const ranges = tv.table.getRanges();
    if (!ranges.length) return null;
    const range = ranges[ranges.length - 1];
    const rowComps = tv.table.getRows("active");
    const rowKeys = rowComps.map((r) => r.getData().key);
    const rowAt = new Map(rowKeys.map((k, i) => [k, i]));
    const columns = tv.table.getColumns().map((c) => c.getField()).filter(Boolean);
    const colAt = new Map(columns.map((c, i) => [c, i]));
    const rs = range.getRows().map((r) => rowAt.get(r.getData().key)).filter((i) => i !== undefined);
    const cs = range.getColumns().map((c) => colAt.get(c.getField())).filter((i) => i !== undefined);
    if (!rs.length || !cs.length) return null;
    const lo = (list) => list.reduce((a, b) => Math.min(a, b), Infinity);
    const hi = (list) => list.reduce((a, b) => Math.max(a, b), -1);
    return { rowKeys, rowComps, columns, startRow: lo(rs), endRow: hi(rs), startCol: lo(cs), endCol: hi(cs) };
  }

  function tvPaste(text) {
    const matrix = TE.parseTSV(text);
    if (!matrix.length) { showToast("El portapapeles no tiene texto para pegar.", true); return; }
    const sel = tvSelection();
    if (!sel) { showToast("Elegí primero una celda o un rango donde pegar.", true); return; }
    const { cells, outside } = TE.pasteCells(matrix, {
      rowKeys: sel.rowKeys, columns: sel.columns, startRow: sel.startRow, startCol: sel.startCol,
      rangeRows: sel.endRow - sel.startRow + 1, rangeCols: sel.endCol - sel.startCol + 1
    });
    tvRunEdit(cells, { title: "Pegar en la tabla", alwaysPreview: true, outside });
  }

  function tvClearRange() {
    const sel = tvSelection();
    if (!sel) return;
    tvRunEdit(TE.clearCells(sel).cells, { title: "Borrar el rango" });
  }

  // Valor de una celda origen del relleno: la zona se copia por id; el resto, tal como la vista lo muestra.
  function tvFillValue(key, column) {
    const row = tableView && tableView.table.getRow(key);
    const d = row ? row.getData() : null;
    if (!d) return "";
    return column === "zona" ? ((d.zonas[0] || {}).id || "") : d[column];
  }

  // Relleno hacia abajo o a la derecha del rango actual hasta la celda soltada ({ row, col } en índices de la vista).
  function tvFillRange(sel, target) {
    const rowOver = target.row - sel.endRow;
    const colOver = target.col - sel.endCol;
    if (target.row < 0 || target.col < 0 || (rowOver <= 0 && colOver <= 0)) return;
    const down = rowOver >= colOver;
    const { cells, outside } = TE.fillCells({
      rowKeys: sel.rowKeys, columns: sel.columns,
      source: { startRow: sel.startRow, endRow: sel.endRow, startCol: sel.startCol, endCol: sel.endCol },
      direction: down ? "down" : "right", count: down ? rowOver : colOver
    }, tvFillValue);
    tvRunEdit(cells, { title: "Rellenar el rango", outside });
  }

  // Catálogos con las entradas que el humano eligió crear, como entradas virtuales: la simulación las acepta sin crear nada.
  function tvVirtualCatalogs(creates) {
    const cat = tvCatalogs();
    creates.forEach((c, i) => (c.column === "zona" ? cat.zones : cat.statuses).push({ id: "__nuevo_" + i, name: c.name }));
    return cat;
  }

  // Paso común: celdas crudas → resolver catálogo → simular por la puerta → (vista previa) → aplicar por la puerta.
  // La vista previa es obligatoria al pegar; al rellenar y borrar sólo si algo se omite o hay propuestas de catálogo.
  function tvRunEdit(cells, o) {
    if (!tableView || !cells.length) return;
    const decisions = { proposals: {}, unknown: {} };
    const evaluate = () => {
      const batch = TE.resolveBatch(cells, tvCatalogs(), decisions);
      const sim = applyTableEdits(batch.changes, { dryRun: true, catalogs: tvVirtualCatalogs(batch.creates) });
      const skipped = [...batch.skipped, ...sim.skipped];
      return { batch, sim, notes: batch.notes, shown: skipped.filter((x) => x.reason !== "sin cambio"), unchanged: skipped.length - skipped.filter((x) => x.reason !== "sin cambio").length };
    };
    const commit = (st) => {
      // Crear es permanente: sólo lo que el humano eligió en la vista previa, con las funciones dueñas de siempre.
      for (const c of st.batch.creates) { if (c.column === "zona") createZone(c.name); else createStatus(c.name); }
      const batch = st.batch.creates.length ? TE.resolveBatch(cells, tvCatalogs(), decisions) : st.batch;
      const res = applyTableEdits(batch.changes);
      if (tableView) { tableView.signature = null; refreshTableView(); }
      showToast(`Se aplicaron ${res.applied.length}, se omitieron ${batch.skipped.length + res.skipped.length + (o.outside || 0)}. Ctrl+Z lo deshace en un solo paso.`);
    };
    const first = evaluate();
    const hasNotes = first.notes.normalized.length + first.notes.proposals.length + first.notes.unknown.length > 0;
    if (!o.alwaysPreview && !hasNotes && !first.shown.length && !o.outside) {
      if (first.sim.applied.length) commit(first);
      return;
    }
    if (!o.alwaysPreview && !hasNotes && !first.sim.applied.length) {
      showToast("No se aplicó nada: " + ((first.shown[0] || {}).reason || "sin cambios"), true);
      return;
    }
    tvEditPreview(o, decisions, evaluate, commit);
  }

  // Ventana de vista previa (el patrón de modal de la app): «Se aplican N, se omiten M», lo omitido con su motivo, y por cada
  // valor de catálogo dudoso lo que hay que decidir. Nada se escribe hasta Aplicar; Cancelar (o Esc) deja todo igual.
  function tvEditPreview(o, decisions, evaluate, commit) {
    openModalLayer();
    const card = el("div", "modal-card", null, modalBackdrop);
    card.style.width = "min(760px, 94vw)";
    const head = el("div", "modal-head", null, card);
    el("h2", "", o.title, head);
    const body = el("div", "modal-body", null, card);
    const foot = el("div", "", null, card);
    foot.style.cssText = "display:flex;justify-content:flex-end;gap:8px;padding:12px 18px;border-top:1px solid var(--border);";
    const bCancel = el("button", "btn-outline", "Cancelar", foot);
    const bApply = el("button", "btn-primary", "Aplicar", foot);
    bCancel.onclick = closeModal;
    const describe = tableEditDeps().describe;
    let st = null;
    const render = () => {
      st = evaluate();
      const omitted = st.shown.length + st.unchanged + (o.outside || 0);
      body.replaceChildren();
      const sum = el("div", "", `Se aplican ${st.sim.applied.length}, se omiten ${omitted}`, body);
      sum.style.cssText = "font-weight:700;font-size:14px;";
      sum.className = "tv-preview-summary";
      bApply.disabled = st.sim.applied.length === 0;
      for (const n of st.notes.normalized) el("div", "", `Se normaliza «${n.raw}» → «${n.to}» (${n.count} celda(s)).`, body).style.fontSize = "12px";
      for (const p of st.notes.proposals) {
        const row = el("label", "tv-preview-proposal", null, body);
        row.style.cssText = "display:flex;gap:8px;align-items:center;font-size:12px;";
        const cb = el("input", "", null, row);
        cb.type = "checkbox";
        cb.checked = decisions.proposals[p.id] !== false;
        cb.onchange = () => { decisions.proposals[p.id] = cb.checked; render(); };
        el("span", "", `¿Corregir «${p.raw}» → «${p.entry.name || p.entry.id}»? (${p.count} celda(s), parece un error de ortografía)`, row);
      }
      for (const u of st.notes.unknown) {
        const row = el("div", "tv-preview-unknown", null, body);
        row.style.cssText = "display:flex;gap:8px;align-items:center;flex-wrap:wrap;font-size:12px;";
        el("span", "", `«${u.raw}» no existe en ${u.column === "zona" ? "las zonas" : u.column === "sup" ? "los supervisores" : "los estados"} (${u.count} celda(s)):`, row);
        const sel = el("select", "", null, row);
        const cur = decisions.unknown[u.id] || { mode: "omit" };
        const add = (value, label) => { const opt = el("option", "", label, sel); opt.value = value; opt.selected = value === (cur.mode === "map" ? "map:" + cur.target : cur.mode); };
        add("omit", "Omitir esas celdas");
        if (u.canCreate) add("create", `Crear «${u.raw}» (permanente)`);
        const list = tvCatalogs()[TE.CATALOG_OF[u.column]] || [];
        for (const e of list) add("map:" + e.id, `Usar «${e.name || e.id}»`);
        sel.onchange = () => {
          const v = sel.value;
          decisions.unknown[u.id] = v.startsWith("map:") ? { mode: "map", target: v.slice(4) } : { mode: v };
          render();
        };
      }
      if (omitted) {
        el("div", "pop-title", "Se omiten", body);
        const list = el("div", "tv-preview-skipped", null, body);
        list.style.cssText = "font-size:12px;max-height:220px;overflow:auto;border:1px solid var(--border);border-radius:8px;padding:6px 8px;";
        for (const x of st.shown.slice(0, 80)) el("div", "", `${describe(x.key)} · ${x.field}: ${x.reason}`, list);
        if (st.shown.length > 80) el("div", "", `…y ${st.shown.length - 80} más`, list);
        if (o.outside) el("div", "", `${o.outside} celda(s) caen fuera de la tabla: no se crean puntos.`, list);
        if (st.unchanged) el("div", "", `${st.unchanged} celda(s) ya tenían ese valor.`, list);
      }
    };
    bApply.onclick = () => { closeModal(); commit(st); };
    render();
  }

  // Control de relleno propio (el de Tabulator escribe por su cuenta y está apagado): un cuadro en la esquina inferior derecha
  // del rango; al soltarlo sobre otra celda se rellena hacia abajo o a la derecha, por la puerta.
  function tvInitFillHandle(tv, body) {
    const handle = el("div", "tv-fill", null, body);
    handle.title = "Arrastrá hacia abajo o a la derecha para rellenar con el contenido del rango";
    handle.style.cssText = "position:absolute;display:none;width:9px;height:9px;background:#1D4ED8;border:1px solid #fff;cursor:crosshair;z-index:5;";
    let pending = false;
    const place = () => {
      pending = false;
      if (tableView !== tv) return;
      const sel = tvSelection();
      let visible = false;
      if (sel) {
        const rowEl = sel.rowComps[sel.endRow].getElement();
        const cellEl = rowEl && rowEl.isConnected ? rowEl.querySelector('[tabulator-field="' + sel.columns[sel.endCol] + '"]') : null;
        const header = body.querySelector(".tabulator-header");
        if (cellEl) {
          const b = cellEl.getBoundingClientRect();
          const h = body.getBoundingClientRect();
          const top0 = header ? header.getBoundingClientRect().bottom : h.top;
          if (b.bottom <= h.bottom + 1 && b.bottom >= top0 && b.right <= h.right + 1 && b.right >= h.left) {
            handle.style.left = Math.round(b.right - h.left - 6) + "px";
            handle.style.top = Math.round(b.bottom - h.top - 6) + "px";
            visible = true;
          }
        }
      }
      handle.style.display = visible ? "block" : "none";
    };
    const schedule = () => { if (!pending) { pending = true; w.requestAnimationFrame(place); } };
    for (const name of ["rangeAdded", "rangeChanged", "rangeRemoved"]) tv.table.on(name, schedule);
    body.addEventListener("scroll", schedule, true);
    // Eventos de puntero: preventDefault en pointerdown suprime el mousedown de compatibilidad, así que Tabulator no ve el
    // arrastre y su selección de rango no se estira por debajo; el fin del arrastre se escucha en el documento.
    handle.addEventListener("pointerdown", (ev) => {
      ev.preventDefault();
      const root = handle.getRootNode();
      const owner = handle.ownerDocument;
      const done = (up) => {
        owner.removeEventListener("pointerup", done, true);
        const hit = root.elementFromPoint(up.clientX, up.clientY);
        const cellEl = hit && hit.closest ? hit.closest(".tabulator-cell") : null;
        const sel = cellEl ? tvSelection() : null;
        if (!sel) return;
        const rowEl = cellEl.closest(".tabulator-row");
        tvFillRange(sel, { row: sel.rowComps.findIndex((r) => r.getElement() === rowEl), col: sel.columns.indexOf(cellEl.getAttribute("tabulator-field")) });
      };
      owner.addEventListener("pointerup", done, true);
    });
  }
  // ===== R26 puerta de escritura: fin =====

  // =========================================================================
  // 12. ASIGNACIÓN DE ZONAS, COLORES, SUPERVISORES Y POPOVERS
  // =========================================================================
  // Escritores dueños de cada asignación: los usan el mapa (assign…ToIndices) y la puerta de la Vista tabla
  // (applyTableEdits); la regla de cada una vive sólo acá. (El color es un solo f.set y lo escribe cada uno.)
  function writeZone(f, zoneId, additive) {
    if (!zoneId) {
      f.set("bloqueId", "");
      f.set("bloques", []);
      return;
    }
    const cur = Array.isArray(f.get("bloques")) ? f.get("bloques") : [];
    f.set("bloqueId", zoneId);
    f.set("bloques", additive ? [...new Set([...cur, zoneId])] : [zoneId]);
  }
  function writeSupervisor(f, supId) {
    if (supId !== "default") state.multiSupervisorEnabled = true;
    f.set("supervisorId", supId);
  }
  function writeStatus(f, statusId) {
    f.set("estadoEjec", statusId);
  }

  function assignZoneToIndices(indices, zoneId, additive = true) {
    if (!indices.length) return;
    pushUndoSnapshot("Cambio de zona");
    const hist = beginHistory(indices.map((i) => state.points[i]).filter(Boolean), ["bloqueId", "bloques"]);
    for (const idx of indices) {
      const f = state.points[idx];
      if (f) writeZone(f, zoneId, additive);
    }
    hist.commit({ origin: "user", action: "Cambio de zona" });
    styleCache = new WeakMap();
    markDirty();
    refreshAll();
    showToast(zoneId ? `Asignados ${indices.length} elemento(s) a ${state.zones.get(zoneId)?.name || zoneId}.` : "Zona quitada.");
  }

  // `live`: continuación de un arrastre del selector de color nativo; el primer cambio ya
  // dejó su punto de deshacer y el resto no apila uno por cada movimiento.
  function assignCustomColorToIndices(indices, hexColor, live = false) {
    if (!indices.length) return;
    if (!live) pushUndoSnapshot(hexColor ? "Cambio de color" : "Sin color");
    for (const idx of indices) {
      const f = state.points[idx];
      if (f) f.set("colorPersonalizado", hexColor || "");
    }
    styleCache = new WeakMap();
    markDirty();
    refreshAll();
  }

  // Historial del color: un arrastre del selector es UNA acción (un lote, una entrada por punto) que se
  // escribe al terminar de arrastrar, no una por cada movimiento.
  let colorHistory = null;
  function flushColorHistory() {
    if (!colorHistory) return;
    const { hist, timer } = colorHistory;
    colorHistory = null;
    w.clearTimeout(timer);
    hist.commit({ origin: "user", action: "Cambio de color" });
  }

  function assignColorWithHistory(indices, hexColor, live = false) {
    if (!indices.length) return;
    if (!live || !colorHistory) {
      flushColorHistory();
      colorHistory = { hist: beginHistory(indices.map((i) => state.points[i]).filter(Boolean), ["colorPersonalizado"]), timer: null };
    }
    assignCustomColorToIndices(indices, hexColor, live);
    w.clearTimeout(colorHistory.timer);
    colorHistory.timer = w.setTimeout(flushColorHistory, 600);
  }

  function assignSupervisorToIndices(indices, supId) {
    const hist = beginHistory(indices.map((i) => state.points[i]).filter(Boolean), ["supervisorId"]);
    for (const idx of indices) {
      const f = state.points[idx];
      if (f) writeSupervisor(f, supId);
    }
    hist.commit({ origin: "user", action: "Cambio de supervisor" });
    styleCache = new WeakMap();
    markDirty();
    refreshAll();
  }

  function deleteIndices(indices) {
    if (!indices.length) return;
    if (indices.length > 1 && !w.confirm(`¿Eliminar ${indices.length} elementos seleccionados? (Puedes revertir con Ctrl+Z)`)) return;
    pushUndoSnapshot(`Eliminar ${indices.length} elemento(s)`);
    const toRemove = new Set(indices);
    state.points = state.points.filter((_, i) => !toRemove.has(i));
    state.selected.clear();
    state.focused = -1;
    ensureVectorLayer();
    markDirty();
    refreshAll();
    showToast(`Eliminados ${indices.length} elemento(s).`, false, { label: "Deshacer", run: performUndo });
  }

  function createZone(name, color) {
    const raw = String(name || "").trim();
    const shortClean = raw.toUpperCase().replace(/[^A-Z0-9_-]/g, "");
    let id = "";
    if (shortClean && shortClean.length <= 6 && !state.zones.has(shortClean)) {
      id = shortClean;
    } else {
      let n = state.zones.size + 1;
      while (state.zones.has("Z" + n)) n++;
      id = "Z" + n;
    }
    const used = new Set([...state.zones.values()].map(z => z.color.toUpperCase()));
    const chosenColor = isHex(color) ? color : nextHighContrastColor(used);
    state.zones.set(id, { id, name: raw || id, color: chosenColor, customRing: null });
    // Con un filtro por zona activo, la nueva se suma a las visibles: si no, nacería oculta.
    if (state.columnFilters.has("zona")) setZoneVisible(id, true);
    markDirty();
    refreshAll();
    return id;
  }

  // El filtro de puntos por zona vive en el motor unico: columnFilters["zona"] guarda las claves
  // VISIBLES (id plegado; "__NONE__" = sin zona = la clave de vacio del motor). Una fila con varias
  // zonas se ve mientras ALGUNA este visible. Crear una zona la suma al filtro activo.
  const zoneKey = (id) => (id === "__NONE__" ? EMPTY_FILTER_KEY : CAT.foldText(id));
  const allZoneKeys = () => [...state.zones.keys()].map(zoneKey).concat(EMPTY_FILTER_KEY);
  const isZoneVisible = (id) => {
    const cur = state.columnFilters.get("zona");
    return !cur || cur.has(zoneKey(id));
  };
  const setZoneVisible = (id, on) => {
    const next = withKeyVisible(state.columnFilters.get("zona") || null, allZoneKeys(), zoneKey(id), on);
    if (next) state.columnFilters.set("zona", next);
    else state.columnFilters.delete("zona");
  };
  // «Solo esta»: unica zona visible. Si es la unica que existe, no hay nada que filtrar.
  const showOnlyZone = (id) => {
    const keys = allZoneKeys();
    const only = new Set([zoneKey(id)]);
    if (keys.every((k) => only.has(k))) state.columnFilters.delete("zona");
    else state.columnFilters.set("zona", only);
  };

  function deleteZone(zoneId) {
    if (["D", "T", "F"].includes(zoneId)) {
      showToast("Las zonas base D, T y F no se eliminan.", true);
      return;
    }
    state.zones.delete(zoneId);
    // Ya fuera del mapa, su clave sale del filtro; si no quedaba nada oculto, el filtro desaparece.
    if (state.columnFilters.has("zona")) setZoneVisible(zoneId, false);
    for (const f of state.points) {
      const cur = Array.isArray(f.get("bloques")) ? f.get("bloques").filter(z => z !== zoneId) : [];
      f.set("bloques", cur);
      if (f.get("bloqueId") === zoneId) f.set("bloqueId", cur[0] || "");
    }
    styleCache = new WeakMap();
    markDirty();
    refreshAll();
    showToast(`Zona "${zoneId}" eliminada.`);
  }

  // El filtro por estado vive en el motor unico: columnFilters["estado"] guarda las claves
  // VISIBLES (nombre plegado, mas la clave de vacio para filas de estado desconocido). Un
  // estado no se renombra ni se borra, asi que la clave es estable; crear uno lo suma.
  const statusKey = (st) => CAT.foldText(st.name);
  const allStatusKeys = () => [...state.statuses.values()].map(statusKey).concat(EMPTY_FILTER_KEY);
  const isStatusVisible = (st) => {
    const cur = state.columnFilters.get("estado");
    return !cur || cur.has(statusKey(st));
  };
  const setStatusVisible = (st, on) => {
    const next = withKeyVisible(state.columnFilters.get("estado") || null, allStatusKeys(), statusKey(st), on);
    if (next) state.columnFilters.set("estado", next);
    else state.columnFilters.delete("estado");
  };

  function createStatus(name, color) {
    const raw = String(name || "").trim();
    if (!raw) return null;
    const baseId = raw.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "") || ("st_" + Date.now());
    let id = baseId;
    let k = 2;
    while (state.statuses.has(id)) id = `${baseId}_${k++}`;
    const used = new Set([...state.statuses.values()].map(s => s.color.toUpperCase()));
    const chosenColor = isHex(color) ? color : nextHighContrastColor(used);
    state.statuses.set(id, { id, name: raw, color: chosenColor });
    // Si hay un filtro por estado activo, el nuevo estado se suma a los visibles: de lo
    // contrario quedaria oculto sin que nadie lo pidiera.
    if (state.columnFilters.has("estado")) setStatusVisible(state.statuses.get(id), true);
    markDirty();
    refreshAll();
    return id;
  }

  function assignStatusToIndices(indices, statusId) {
    if (!indices.length || !state.statuses.has(statusId)) return;
    pushUndoSnapshot("Cambio de estado");
    const hist = beginHistory(indices.map((i) => state.points[i]).filter(Boolean), ["estadoEjec"]);
    for (const idx of indices) {
      const f = state.points[idx];
      if (f) writeStatus(f, statusId);
    }
    hist.commit({ origin: "user", action: "Cambio de estado" });
    markDirty();
    refreshAll();
    showToast(`Estado "${state.statuses.get(statusId).name}" asignado a ${indices.length} elemento(s).`);
  }

  function openSupervisorsVisibilityPopover(anchorEl) {
    const r = anchorEl.getBoundingClientRect();
    
    showPopoverAt(r.left, r.bottom + 6, (pop) => {
      pop.style.minWidth = "250px";
      const supIds = [...new Set(state.points.map(f => getSupId(f)))];
      // S22: el chip y la flecha del encabezado comparten estado. `columnFilters["sup"]`
      // guarda los supervisores VISIBLES (inclusión); ocultar X es guardar el complemento.
      const supKey = (sid) => {
        const s = state.supervisors.get(sid);
        const raw = String((s && s.initials) || "");
        return raw === "" ? EMPTY_FILTER_KEY : CAT.foldText(raw);
      };
      const current = state.columnFilters.get("sup") || null;
      const visibleIds = new Set(current ? supIds.filter((sid) => current.has(supKey(sid))) : supIds);
      const applyVisibility = () => {
        if (visibleIds.size === supIds.length) state.columnFilters.delete("sup");
        else state.columnFilters.set("sup", new Set([...visibleIds].map(supKey)));
      };
      const topRow = el("div", "", null, pop);
      topRow.style.cssText = "display:flex;align-items:center;gap:6px;padding:2px 6px 6px;";
      const allCb = el("input", "", null, topRow);
      allCb.type = "checkbox";
      const syncHeader = () => {
        allCb.checked = visibleIds.size === supIds.length;
        allCb.indeterminate = visibleIds.size > 0 && visibleIds.size < supIds.length;
      };
      syncHeader();
      allCb.title = "Marcar o desmarcar todos los supervisores";
      allCb.onchange = () => {
        visibleIds.clear();
        if (allCb.checked) for (const sid of supIds) visibleIds.add(sid);
        applyVisibility();
        syncHeader();
        refreshAll();
      };
      el("span", "pop-title", "Visibilidad por Supervisor", topRow).style.padding = "0";

      const wrap = el("div", "", null, pop);
      wrap.style.cssText = "max-height:260px;overflow-y:auto;display:flex;flex-direction:column;gap:2px;";
      for (const sid of supIds) {
        const sup = state.supervisors.get(sid);
        const label = sid === "default" ? "Sin supervisor" : ((sup && sup.name) || sid);
        const row = el("div", "", null, wrap);
        row.style.cssText = "display:flex;align-items:center;gap:6px;padding:3px 6px;border-radius:6px;";
        const lbl = el("label", "", null, row);
        lbl.style.cssText = "display:flex;align-items:center;gap:6px;font-size:12px;cursor:pointer;flex:1;min-width:0;";
        const cb = el("input", "", null, lbl);
        cb.type = "checkbox";
        cb.dataset.supId = sid;
        cb.checked = visibleIds.has(sid);
        cb.onchange = () => {
          if (cb.checked) visibleIds.add(sid);
          else visibleIds.delete(sid);
          applyVisibility();
          syncHeader();
          refreshAll();
        };
        const dot = el("span", "dot", null, lbl);
        dot.style.background = (sup && sup.color) || "#94a3b8";
        const count = state.points.filter(f => getSupId(f) === sid).length;
        el("span", "", `${label} (${count})`, lbl).style.cssText =
          "overflow:hidden;text-overflow:ellipsis;white-space:nowrap;";
      }
    }, { anchor: anchorEl, key: "supervisors" });
  }

  function openColumnsVisibilityPopover(anchorEl) {
    const r = anchorEl.getBoundingClientRect();
    
    showPopoverAt(r.left, r.bottom + 6, (pop) => {
      pop.style.minWidth = "240px";
      const optionalIds = TABLE_COLUMNS.filter(c => c.id !== "check" && (!c.requiresMultiSup || isMultiSupActive())).map(c => c.id);
      const topRow = el("div", "", null, pop);
      topRow.style.cssText = "display:flex;align-items:center;gap:6px;padding:2px 6px 6px;";
      // Un solo checkbox en el encabezado, como la cabecera de Excel.
      const allCb = el("input", "", null, topRow);
      allCb.type = "checkbox";
      allCb.title = "Marcar o desmarcar todas las columnas";
      const ttl = el("span", "", "Columnas visibles", topRow);
      ttl.style.cssText = "font-weight:700;font-size:11px;text-transform:uppercase;color:#475569;";
      const list = el("div", "", null, pop);
      list.style.cssText = "display:flex;flex-direction:column;gap:2px;max-height:280px;overflow:auto;";

      // El panel no se cierra ni se reconstruye al tocar una casilla: se aplica y se
      // repinta la lista acá mismo. Reabrir el popover desde su propio manejador
      // perdía el ancla (los chips se re-renderizan) y el panel terminaba cerrado.
      const paint = () => {
        const hiddenN = optionalIds.filter(id => state.hiddenColumns.has(id)).length;
        allCb.checked = hiddenN === 0;
        allCb.indeterminate = hiddenN > 0 && hiddenN < optionalIds.length;
        list.replaceChildren();
        const order = orderedTableColumns().filter(c => optionalIds.includes(c.id));
        for (const c of order) {
          const row = el("div", "", null, list);
          row.style.cssText = "display:flex;align-items:center;gap:6px;padding:2px 4px;border-radius:5px;";
          const cb = el("input", "", null, row);
          cb.type = "checkbox";
          cb.id = `col-cb-${c.id}`;
          cb.checked = !state.hiddenColumns.has(c.id);
          cb.onchange = () => {
            if (cb.checked) state.hiddenColumns.delete(c.id);
            else state.hiddenColumns.add(c.id);
            apply();
          };
          const lbl = el("label", "", null, row);
          lbl.htmlFor = cb.id;
          lbl.style.cssText = "flex:1;cursor:pointer;display:flex;align-items:center;gap:6px;";
          el("span", "", c.label || c.id, lbl);
          // S18: reordenar. Mueve la columna dentro del orden guardado del proyecto.
          const canMove = (delta) => {
            const i = state.columnOrder.indexOf(c.id);
            const j = i + delta;
            return i >= 0 && j >= 0 && j < state.columnOrder.length && state.columnOrder[j] !== "check";
          };
          const mkMove = (text, delta, title) => {
            const b = el("button", "", text, row);
            b.type = "button";
            b.title = title;
            b.style.cssText = "padding:0 4px;font-size:10px;line-height:14px;border:1px solid #CBD5E1;background:#fff;border-radius:4px;cursor:pointer;";
            b.disabled = !canMove(delta);
            b.onclick = (ev) => {
              ev.preventDefault();
              ev.stopPropagation();
              if (!canMove(delta)) return;
              const i = state.columnOrder.indexOf(c.id);
              const j = i + delta;
              [state.columnOrder[i], state.columnOrder[j]] = [state.columnOrder[j], state.columnOrder[i]];
              markDirty();
              renderTable();
              paint();
            };
          };
          mkMove("\u25B2", -1, "Mover a la izquierda");
          mkMove("\u25BC", 1, "Mover a la derecha");
        }
      };

      const apply = () => {
        // Una tabla sin ninguna columna no es un estado válido: siempre queda una.
        if (optionalIds.every(id => state.hiddenColumns.has(id))) {
          const first = optionalIds.find(id => id !== "codigo") || optionalIds[0];
          state.hiddenColumns.delete(first);
        }
        markDirty();
        renderTable();
        paint();
      };

      allCb.onchange = () => {
        for (const id of optionalIds) {
          if (allCb.checked) state.hiddenColumns.delete(id);
          else state.hiddenColumns.add(id);
        }
        apply();
      };
      paint();
    }, { anchor: anchorEl, key: "columns", above: true });
  }

  function openZonesVisibilityPopover(anchorEl) {
    const r = anchorEl.getBoundingClientRect();
    
    showPopoverAt(r.left, r.bottom + 6, (pop) => {
      pop.style.minWidth = "250px";
      const allZ = [...state.zones.keys()];
      const hiddenArea = allZ.filter((id) => state.hiddenZoneAreas.has(id)).length;
      const topRow = el("div", "", null, pop);
      topRow.style.cssText = "display:flex;align-items:center;gap:6px;padding:2px 6px 6px;";
      // Un solo checkbox en el encabezado, como la cabecera de Excel, y manda sobre el
      // ÁREA: es el eje que la palabra «zona» describe. Los puntos tienen su casilla
      // por fila, y ninguna de las dos mueve a la otra.
      const allCb = el("input", "", null, topRow);
      allCb.type = "checkbox";
      allCb.checked = hiddenArea === 0;
      allCb.indeterminate = hiddenArea > 0 && hiddenArea < allZ.length;
      allCb.title = "Pintar o no pintar el área de todas las zonas (los puntos no cambian)";
      allCb.onchange = () => {
        const boxes = [...pop.querySelectorAll("input[data-zone-area]")];
        for (const b of boxes) {
          if (allCb.checked) state.hiddenZoneAreas.delete(b.dataset.zoneArea);
          else state.hiddenZoneAreas.add(b.dataset.zoneArea);
          b.checked = allCb.checked;
        }
        markDirty();
        renderFilterControls();
        rebuildOverlayLayers();
      };
      el("span", "pop-title", "Área y puntos por zona", topRow).style.padding = "0";

      const listWrap = el("div", "", null, pop);
      listWrap.style.cssText = "max-height:260px;overflow-y:auto;display:flex;flex-direction:column;gap:2px;";

      const addRow = (id, label, color) => {
        const row = el("div", "", null, listWrap);
        row.style.cssText = "display:flex;align-items:center;gap:6px;padding:3px 6px;border-radius:6px;";
        const lbl = el("label", "", null, row);
        lbl.style.cssText = "display:flex;align-items:center;gap:6px;font-size:12px;cursor:pointer;flex:1;min-width:0;";
        if (color) {
          const d = el("span", "dot", null, lbl);
          d.style.background = color;
        }
        const count = state.points.filter(f => getPointZoneIds(f).includes(id)).length;
        const sp = el("span", "", count ? `${label} (${count})` : label, lbl);
        sp.style.cssText = "overflow:hidden;text-overflow:ellipsis;white-space:nowrap;";

        // S14: dos ejes con nombre, no un ícono. «Área» pinta o no pinta el relleno;
        // «Puntos» decide si los puntos de la zona pasan los filtros. Ninguno mueve al otro.
        const mkToggle = (text, isOn, title, onFlip) => {
          const l = el("label", "", null, row);
          l.style.cssText = "display:flex;align-items:center;gap:3px;font-size:10px;color:#475569;cursor:pointer;white-space:nowrap;";
          const box = el("input", "", null, l);
          box.type = "checkbox";
          box.checked = isOn;
          box.title = title;
          box.onchange = () => onFlip(box.checked);
          el("span", "", text, l);
          return box;
        };

        const cbArea = mkToggle("Área", !state.hiddenZoneAreas.has(id), `Pintar el área de ${label} (los puntos no cambian)`, (on) => {
          if (on) state.hiddenZoneAreas.delete(id);
          else state.hiddenZoneAreas.add(id);
          markDirty();
          renderFilterControls();
          rebuildOverlayLayers();
        });
        cbArea.dataset.zoneArea = id;

        mkToggle("Puntos", isZoneVisible(id), `Mostrar los puntos de ${label}`, (on) => {
          setZoneVisible(id, on);
          refreshAll();
        });

        const bSolo = el("button", "btn-outline", "Solo", row);
        bSolo.style.cssText = "padding:1px 6px;font-size:10px;";
        bSolo.title = "Mostrar los puntos de esta zona y filtrar los de las demás";
        bSolo.onclick = () => {
          showOnlyZone(id);
          refreshAll();
          openZonesVisibilityPopover(anchorEl);
        };
      };

      for (const z of state.zones.values()) {
        const lbl = z.name && z.name !== z.id ? `${z.id} · ${z.name}` : z.id;
        addRow(z.id, lbl, z.color);
      }
      addRow("__NONE__", "Sin zona", "#94A3B8");
    }, { anchor: anchorEl, key: "zones" });
  }

  function openStatusesVisibilityPopover(anchorEl) {
    const r = anchorEl.getBoundingClientRect();
    showPopoverAt(r.left, r.bottom + 6, (pop) => {
      pop.style.minWidth = "240px";
      const stIds = [...state.statuses.keys()];
      const hiddenSt = stIds.filter((id) => !isStatusVisible(state.statuses.get(id))).length;
      const topRow = el("div", "", null, pop);
      topRow.style.cssText = "display:flex;align-items:center;gap:6px;padding:2px 6px 6px;";
      const allCb = el("input", "", null, topRow);
      allCb.type = "checkbox";
      allCb.checked = hiddenSt === 0;
      allCb.indeterminate = hiddenSt > 0 && hiddenSt < stIds.length;
      allCb.title = "Marcar o desmarcar todos los estados";
      allCb.onchange = () => {
        const boxes = [...pop.querySelectorAll("input[data-status-id]")];
        for (const b of boxes) {
          setStatusVisible(state.statuses.get(b.dataset.statusId), allCb.checked);
          b.checked = allCb.checked;
        }
        refreshAll();
      };
      el("span", "pop-title", "Estados de ejecución", topRow).style.padding = "0";

      for (const st of state.statuses.values()) {
        const row = el("label", "pop-item", null, pop);
        row.style.cursor = "pointer";
        const cb = el("input", "", null, row);
        cb.type = "checkbox";
        cb.dataset.statusId = st.id;
        cb.checked = isStatusVisible(st);
        cb.onchange = () => {
          setStatusVisible(st, cb.checked);
          refreshAll();
        };
        const d = el("span", "dot", null, row);
        d.style.background = st.color;
        el("span", "", st.name, row);
      }

      el("div", "pop-sep", null, pop);
      const newRow = el("div", "inline-input-row", null, pop);
      const inpSt = el("input", "", null, newRow);
      inpSt.placeholder = "Nuevo estado...";
      const bAdd = el("button", "btn-primary", "+ Crear", newRow);
      bAdd.onclick = () => {
        if (!inpSt.value.trim()) return;
        createStatus(inpSt.value.trim());
        openStatusesVisibilityPopover(anchorEl);
      };
    }, { anchor: anchorEl, key: "statuses" });
  }

  function openAssignStatusPopover(anchorEl) {
    const r = anchorEl.getBoundingClientRect();
    showPopoverAt(r.left, r.top - 6, (pop) => {
      el("div", "pop-title", "Asignar estado a seleccionados", pop);
      for (const st of state.statuses.values()) {
        const b = el("button", "pop-item", null, pop);
        const d = el("span", "dot", null, b);
        d.style.background = st.color;
        el("span", "", st.name, b);
        b.onclick = () => { closePopover(); assignStatusToIndices(selectedVisibleIndices(), st.id); };
      }
      el("div", "pop-sep", null, pop);
      const newRow = el("div", "inline-input-row", null, pop);
      const inp = el("input", "", null, newRow);
      inp.placeholder = "Nuevo estado...";
      const bAdd = el("button", "btn-primary", "Crear", newRow);
      bAdd.onclick = () => {
        const sid = createStatus(inp.value.trim());
        if (!sid) return;
        closePopover();
        assignStatusToIndices(selectedVisibleIndices(), sid);
      };
    }, { anchor: anchorEl, above: true });
  }

  // opts: { anchor, key, above }. El disparador (anchor) lo da SIEMPRE el llamador: adivinarlo con el objetivo del
  // mousedown devolvía el anfitrión del shadow root (todo clic dentro de la interfaz «caía en el disparador» y el popover no
  // cerraba sobre la tabla). Sin anchor (menús de clic derecho) sólo cuenta la posición.
  function showPopoverAt(x, y, buildFn, opts = {}) {
    const { anchor = null, key = null, above: anchorBottom = false } = opts;
    const cur = layerOf("popover");
    // La clave de categoría es lo más estable: sobrevive a que las fichas se
    // re-rendericen y a que la barra se reposicione sola cada 900 ms.
    if (cur && key && cur.key === key) {
      closePopover();
      return null;
    }
    if (cur && anchor && cur.anchor === anchor) {
      closePopover();
      return null;
    }
    if (cur && !anchor && !cur.anchor && Math.abs(cur.pos.x - x) <= 4 && Math.abs(cur.pos.y - y) <= 4) {
      closePopover();
      return null;
    }
    closePopover();
    const pop = el("div", "popover");
    buildFn(pop);
    root.appendChild(pop);
    const rect = pop.getBoundingClientRect();
    const left = Math.min(Math.max(8, x), w.innerWidth - rect.width - 8);
    const top = anchorBottom
      ? Math.max(8, y - rect.height)
      : Math.min(Math.max(8, y), w.innerHeight - rect.height - 8);
    pop.style.left = left + "px";
    pop.style.top = top + "px";
    openLayer({ kind: "popover", transient: true, anchor, key, pos: { x, y }, contains: (path) => path.includes(pop), close: () => pop.remove() });
    return pop;
  }

  function openAssignZonePopover(anchorEl) {
    const r = anchorEl.getBoundingClientRect();
    showPopoverAt(r.left, r.top - 6, (pop) => {
      el("div", "pop-title", "Asignar seleccionados a Zona", pop);
      for (const z of state.zones.values()) {
        const b = el("button", "pop-item", null, pop);
        const d = el("span", "dot", null, b);
        d.style.background = z.color;
        el("span", "", `${z.id} · ${z.name}`, b);
        b.onclick = () => { closePopover(); assignZoneToIndices(selectedVisibleIndices(), z.id, true); };
      }
      const bNone = el("button", "pop-item", "Quitar de todas las zonas", pop);
      bNone.onclick = () => { closePopover(); assignZoneToIndices(selectedVisibleIndices(), "", false); };

      el("div", "pop-sep", null, pop);
      const newRow = el("div", "inline-input-row", null, pop);
      const inpName = el("input", "", null, newRow);
      inpName.placeholder = "Nueva zona...";
      const bCreate = el("button", "btn-primary", "Crear", newRow);
      bCreate.onclick = () => {
        if (!inpName.value.trim()) return;
        const zid = createZone(inpName.value.trim());
        closePopover();
        assignZoneToIndices(selectedVisibleIndices(), zid, false);
      };
    }, { anchor: anchorEl, above: true });
  }

  function openSelectionMorePopover(x, y, anchor) {
    showPopoverAt(x, y, (pop) => {
      if (state.selected.size === 1) {
        const onlyIdx = selectedVisibleIndices()[0];
        const bEdit = el("button", "pop-item", "✏️ Editar código / tipo / condición...", pop);
        bEdit.onclick = () => { closePopover(); openEditPointModal(onlyIdx); };
      }
      const bFit = el("button", "pop-item", "🔍 Encuadrar selección en mapa", pop);
      bFit.onclick = () => { closePopover(); fitPoints(selectedVisibleIndices()); };

      const bSyncSel = el("button", "pop-item", "🔄 Sincronizar seleccionados con GNAT", pop);
      bSyncSel.onclick = () => {
        closePopover();
        const feats = selectedVisibleIndices().map(i => state.points[i]).filter(Boolean);
        enqueueGnatMetadataSync(feats, true);
      };

      const bColor = el("button", "pop-item", "🎨 Color de referencia (opcional) ▾", pop);
      bColor.onclick = () => openColorPickerPopover(bColor, "#00C853", (c, live) => assignColorWithHistory(selectedVisibleIndices(), c, live), true, true);

      el("div", "pop-sep", null, pop);
      el("div", "pop-title", "Responsable (opcional)", pop);
      for (const s of state.supervisors.values()) {
        const b = el("button", "pop-item", null, pop);
        const d = el("span", "dot", null, b);
        d.style.background = s.color;
        el("span", "", s.id === "default" ? "Sin asignar" : `${s.initials} · ${s.name}`, b);
        b.onclick = () => { closePopover(); assignSupervisorToIndices(selectedVisibleIndices(), s.id); };
      }

      el("div", "pop-sep", null, pop);
      const bDel = el("button", "pop-item", "🗑 Eliminar seleccionados", pop);
      bDel.style.color = "var(--danger)";
      bDel.onclick = () => { closePopover(); deleteIndices(selectedVisibleIndices()); };
    }, { anchor, above: true });
  }

  function openContextMenu(x, y, idx) {
    showPopoverAt(x, y, (pop) => {
      const f = state.points[idx];
      // R25·S2 — frecuentes → secundarias → destructiva al final y separada. Cuando el punto pulsado es parte de
      // una selección múltiple, las acciones de lote (estado, zona, color, borrar) se aplican al conjunto marcado
      // y la cabecera lo dice; las demás actúan sólo sobre este punto y lo rotulan.
      const checked = selectedVisibleIndices();
      const multi = checked.length > 1 && checked.includes(idx);
      const only = multi ? " · solo este punto" : "";
      el("div", "pop-title", getPointCode(f), pop);
      if (multi) el("div", "pop-title", `Aplica a ${checked.length} seleccionados`, pop).style.cssText = "text-transform:none;color:var(--accent);padding-top:0;";

      addMenuBtn(pop, "note", `Detalles${only}`, () => { closePopover(); openEditPointModal(idx); });
      const bSt = addMenuBtn(pop, "flag", "Estado ▸", () => openAssignStatusPopover(bSt));
      const bZone = addMenuBtn(pop, "layers", "Zona ▸", () => openAssignZonePopover(bZone));
      const isOpening = f.get("tipo") === "APERTURA";
      addMenuBtn(pop, "toggle", (isOpening ? "Convertir en poste normal" : "Marcar como apertura") + only, () => {
        closePopover();
        const hist = beginHistory([f], ["tipo"]);
        f.set("tipo", f.get("tipo") === "APERTURA" ? "PUNTO" : "APERTURA");
        hist.commit({ origin: "user", action: "Cambio de tipo" });
        styleCache = new WeakMap();
        markDirty();
        refreshAll();
      });

      el("div", "pop-sep", null, pop);
      addMenuBtn(pop, "refresh", `Sincronizar con GNAT${only}`, () => { closePopover(); enqueueGnatMetadataSync([f], true); });
      const bColor = addMenuBtn(pop, "palette", "Color de referencia ▸", () => openColorPickerPopover(bColor, getPointColor(f), (c, live) => assignColorWithHistory(selectedVisibleIndices(), c, live), false, true));
      addMenuBtn(pop, "clock", `Historial de este punto${only}`, () => { closePopover(); openHistoryPanel({ pointId: String(f.get("id")), pointCode: getPointCode(f) }); });

      el("div", "pop-sep", null, pop);
      addMenuBtn(pop, "trash", "Eliminar", () => { closePopover(); deleteIndices(selectedVisibleIndices()); }, { color: "var(--danger)" });
    });
  }

  function rememberRecentColor(hex) {
    if (!isHex(hex)) return;
    const up = hex.toUpperCase();
    state.recentColors = [up, ...state.recentColors.filter(c => c.toUpperCase() !== up)].slice(0, 6);
  }

  function openColorPickerPopover(anchorEl, currentColor, onPick, anchorAbove = false, allowReset = false) {
    const r = anchorEl.getBoundingClientRect();
    showPopoverAt(anchorAbove ? r.left : r.right + 6, anchorAbove ? r.top - 6 : r.top, (pop) => {
      pop.style.minWidth = "210px";
      el("div", "pop-title", "Paleta de alto contraste", pop);
      const grid = el("div", "palette-grid", null, pop);
      for (const c of HIGH_CONTRAST_PALETTE) {
        const sw = el("button", "swatch", "", grid);
        labelBtn(sw, "Color " + c);
        sw.style.background = c;
        if (c.toUpperCase() === String(currentColor || "").toUpperCase()) sw.style.outline = "2px solid #0F172A";
        sw.onclick = () => { rememberRecentColor(c); onPick(c); closePopover(); };
      }

      if (state.recentColors.length) {
        el("div", "pop-title", "Recientes", pop).style.marginTop = "4px";
        const rGrid = el("div", "recent-swatches", null, pop);
        for (const c of state.recentColors) {
          const sw = el("button", "swatch", "", rGrid);
          labelBtn(sw, "Color reciente " + c);
          sw.style.background = c;
          sw.onclick = () => { rememberRecentColor(c); onPick(c); closePopover(); };
        }
      }

      el("div", "pop-sep", null, pop);
      const customRow = el("div", "inline-input-row", null, pop);
      const inp = el("input", "", null, customRow);
      inp.type = "color";
      inp.style.cssText = "width:34px;height:28px;padding:1px;border-radius:6px;border:1px solid var(--border);";
      inp.value = isHex(currentColor) ? currentColor : "#00C853";
      let dragging = false;
      inp.oninput = () => { onPick(inp.value, dragging); dragging = true; };
      const bApply = el("button", "btn-primary", "Aplicar", customRow);
      bApply.style.cssText = "flex:1;justify-content:center;padding:4px 8px;font-size:11px;";
      bApply.onclick = () => { rememberRecentColor(inp.value); onPick(inp.value); closePopover(); };

      if (allowReset) {
        // «Sin color»: borra el color personalizado; el punto vuelve al color de su modo.
        const bReset = el("button", "pop-item", "", pop);
        bReset.style.marginTop = "4px";
        bReset.title = "Sin color: quita el color personalizado";
        bReset.setAttribute("aria-label", "Sin color");
        const none = el("span", "swatch swatch-none", "", bReset);
        none.style.cssText = "background:#fff;position:relative;overflow:hidden;";
        el("span", "", "Sin color", bReset);
        bReset.onclick = () => { onPick(""); closePopover(); };
      }
    }, { anchor: anchorEl, above: anchorAbove });
  }

  // =========================================================================
  // 13. MENÚS DE LA BARRA SUPERIOR (ARCHIVO, ZONAS D/T/F, VISTA, HERRAMIENTAS)
  // =========================================================================
  const addMenuBtn = (pop, iconName, label, onClick, opts = {}) => {
    const b = el("button", "pop-item", "", pop);
    // R25·S4 — un ítem deshabilitado dice por qué (subtítulo + tooltip), en vez de quedar mudo.
    b.innerHTML = (iconName ? iconHtml(iconName, 14) : "") + `<span>${label}${opts.disabled && opts.why ? `<small class="pop-why">${opts.why}</small>` : ""}</span>`;
    if (opts.disabled) { b.disabled = true; if (opts.why) b.title = opts.why; }
    if (opts.color) b.style.color = opts.color;
    b.onclick = onClick;
    return b;
  };

  btnArchivo.onclick = () => {
    const r = btnArchivo.getBoundingClientRect();
    showPopoverAt(r.left, r.bottom + 6, (pop) => {
      el("div", "pop-title", "Proyecto e Importación", pop);
      addMenuBtn(pop, "folder", "Proyectos recientes / Nuevo en blanco", () => { closePopover(); openStartModal(); });
      addMenuBtn(pop, "filePlus", "Pegar tabla o códigos desde Excel...", () => { closePopover(); openPasteCodesModal(); });
      addMenuBtn(pop, "upload", "Abrir archivo (KMZ, JSON, Preset PT, CSV)...", () => { closePopover(); hiddenFileInput.click(); });

      el("div", "pop-sep", null, pop);
      el("div", "pop-title", "Exportar y Respaldo", pop);
      addMenuBtn(pop, "download", "Guardar copia (.json)", () => { closePopover(); downloadJSON(); });
      addMenuBtn(pop, "download", "Exportar mapa completo (.kmz)", () => { closePopover(); downloadKMZ(); }, { disabled: state.points.length === 0 && state.spans.length === 0, why: "Sin puntos para exportar" });
      addMenuBtn(pop, "table", "Exportar tabla (.csv)", () => { closePopover(); downloadCSV(); }, { disabled: state.points.length === 0, why: "Sin puntos para exportar" });

      if (typeof w.showDirectoryPicker === "function") {
        const label = !state.backupDirHandle
          ? "Carpeta autoguardado (OneDrive / PC)..."
          : state.backupDirPerm === "granted"
            ? `Carpeta activa: ${state.backupDirHandle.name} (cambiar)`
            : `Reautorizar carpeta: ${state.backupDirHandle.name}`;
        addMenuBtn(pop, "folder", label, async () => {
          closePopover();
          try {
            if (state.backupDirHandle && state.backupDirPerm !== "granted") {
              const p = await state.backupDirHandle.requestPermission({ mode: "readwrite" });
              state.backupDirPerm = p;
              if (p === "granted") { await autosaveNow(); showToast(`Carpeta "${state.backupDirHandle.name}" reconectada.`); return; }
            }
            const handle = await w.showDirectoryPicker({ mode: "readwrite", startIn: "documents" });
            state.backupDirHandle = handle;
            state.backupDirPerm = "granted";
            await dbSaveSetting("backupDirHandle", handle);
            await autosaveNow();
            showToast(`Carpeta "${handle.name}" vinculada.`);
          } catch (_) {}
        });
      }

      el("div", "pop-sep", null, pop);
      addMenuBtn(pop, "users", "Equipo / Supervisores (CC, TL, RD, JB)...", () => { closePopover(); openSupervisorsModal(); });
      addMenuBtn(pop, "undo", `Deshacer último cambio (Ctrl+Z)${state.undoStack.length ? ` · ${state.undoStack.length}` : ""}`, () => { closePopover(); performUndo(); }, { disabled: state.undoStack.length === 0, why: "Sin cambios para deshacer" });
      el("div", "pop-sep", null, pop);
      el("div", "pop-title", "Información", pop);
      addMenuBtn(pop, "info", "Info (versión, almacenamiento, notas)...", () => { closePopover(); openInfoModal(); });
    }, { anchor: btnArchivo });
  };

  // R25·S8 — el administrador de zonas y polígonos ya no es un botón de la barra: vive en Vista ▸ «Polígonos de zona».
  const openZonePolygons = () => {
    const r = btnVista.getBoundingClientRect();
    showPopoverAt(r.left, r.bottom + 6, (pop) => {
      el("div", "pop-title", "Polígonos de zona (D · T · F)", pop);
      for (const z of state.zones.values()) {
        const row = el("div", "inline-input-row", null, pop);
        const colorBtn = el("button", "swatch", "", row);
        colorBtn.style.background = z.color;
        labelBtn(colorBtn, "Cambiar color");
        colorBtn.onclick = () => openColorPickerPopover(colorBtn, z.color, (newColor) => {
          z.color = newColor; styleCache = new WeakMap(); markDirty(); refreshAll();
        });

        // Ocultar/mostrar la zona entera: pines y polígono, con el mismo set que
        // usa el filtro de puntos, para que la tabla y el mapa no se contradigan.
        const isHidden = !isZoneVisible(z.id);
        const bEye = el("button", "btn-outline icon-btn", "", row);
        bEye.textContent = isHidden ? "◌" : "◉";
        labelBtn(bEye, isHidden
          ? `Mostrar "${z.name}" en el mapa`
          : `Ocultar "${z.name}" del mapa (puntos y polígono)`);
        if (isHidden) bEye.style.opacity = "0.55";
        bEye.onclick = () => {
          setZoneVisible(z.id, !isZoneVisible(z.id));
          markDirty(); refreshAll(); openZonePolygons();
        };

        const nameInp = el("input", "", null, row);
        nameInp.type = "text";
        nameInp.value = z.name || z.id;
        nameInp.onchange = () => { z.name = nameInp.value.trim() || z.id; markDirty(); refreshAll(); };

        const bAutoPoly = el("button", "btn-outline icon-btn", "", row);
        setBtn(bAutoPoly, "refresh", "", 13);
        labelBtn(bAutoPoly, `Autogenerar polígono de "${z.name}"`);
        bAutoPoly.onclick = () => { closePopover(); generateZonePolygonFromPoints(z.id); };

        const bEditPoly = el("button", "btn-outline icon-btn", "", row);
        setBtn(bEditPoly, "edit", "", 13);
        labelBtn(bEditPoly, `Editar vértices de "${z.name}"`);
        bEditPoly.onclick = () => { closePopover(); startPolygonEditMode(z.id); };

        const bDrawPoly = el("button", "btn-outline icon-btn", "", row);
        setBtn(bDrawPoly, "polygon", "", 13);
        labelBtn(bDrawPoly, `Dibujar polígono nuevo para "${z.name}"`);
        bDrawPoly.onclick = () => { closePopover(); startPolygonDrawMode(z.id); };

        if (!["D", "T", "F"].includes(z.id)) {
          const bDelZ = el("button", "btn-outline icon-btn", "", row);
          setBtn(bDelZ, "trash", "", 13);
          labelBtn(bDelZ, `Eliminar zona "${z.id}"`);
          bDelZ.style.color = "var(--danger)";
          bDelZ.onclick = () => { deleteZone(z.id); openZonePolygons(); };
        } else {
          const locked = el("span", "", "base", row);
          locked.title = "Zona base D/T/F: no se elimina, se oculta con el botón de visibilidad";
          locked.style.opacity = "0.6";
          locked.style.fontSize = "11px";
        }
      }

      el("div", "pop-sep", null, pop);
      const newRow = el("div", "inline-input-row", null, pop);
      const inpNew = el("input", "", null, newRow);
      inpNew.placeholder = "Nueva zona (ej. V2, Tramo 2)...";
      const bAdd = el("button", "btn-primary", "+ Crear", newRow);
      bAdd.onclick = () => { if (!inpNew.value.trim()) return; createZone(inpNew.value.trim()); openZonePolygons(); };

      el("div", "pop-sep", null, pop);
      addMenuBtn(pop, "zap", "Autogenerar polígonos desde puntos", () => {
        closePopover();
        for (const z of state.zones.values()) {
          const pts = state.points.filter(f => getPointZoneIds(f).includes(z.id));
          if (pts.length >= 3) generateZonePolygonFromPoints(z.id);
        }
      });
    }, { anchor: btnVista });
  };

  // S21: menú en cascada. Un solo componente para toda la barra: cada fila es casilla
  // (varios), radio (uno solo) o submenú. La marca visual es la que impide pedir «varios
  // colores a la vez»: una dimensión excluyente se dibuja con radios y punto.
  // El submenú abre al pasar el mouse con retardo —sin retardo, cruzar en diagonal hacia
  // otra fila lo abre de paso— y vive DENTRO del popover, así el click-afuera sigue
  // reconociéndolo y no cierra el menú padre antes de que el clic llegue al botón.
  const cascadeMark = (it) => {
    if (it.kind === "radio") return it.active ? "\u25CF" : "\u25CB";
    if (it.kind === "check") return it.active ? "\u2611" : "\u2610";
    return "";
  };

  function openCascade(anchorEl, spec) {
    const r = anchorEl.getBoundingClientRect();
    return showPopoverAt(r.left, r.bottom + 6, (pop) => {
      pop.style.minWidth = "236px";
      let fly = null;
      let flyRow = null;
      let timer = 0;
      const closeFly = () => {
        if (timer) { clearTimeout(timer); timer = 0; }
        if (fly) { fly.remove(); fly = null; }
        if (flyRow) { flyRow.classList.remove("active-pill"); flyRow = null; }
      };
      const openFly = (row, items) => {
        if (flyRow === row) return;
        closeFly();
        flyRow = row;
        row.classList.add("active-pill");
        fly = el("div", "popover");
        fly.style.cssText = "position:absolute;min-width:216px;padding:4px;";
        const pr = pop.getBoundingClientRect();
        if (pr.right + 220 > w.innerWidth - 8) fly.style.right = "calc(100% - 2px)";
        else fly.style.left = "calc(100% - 2px)";
        fly.style.top = Math.max(0, row.offsetTop - 6) + "px";
        pop.appendChild(fly);
        for (const it of items) {
          if (it.kind === "sep") { el("div", "pop-sep", null, fly); continue; }
          const b = el("button", "pop-item", "", fly);
          b.innerHTML = `<span style="min-width:15px;display:inline-block">${cascadeMark(it)}</span><span>${it.label}</span>`;
          b.onclick = () => { closeFly(); it.pick(); };
        }
        fly.onmouseenter = () => { if (timer) { clearTimeout(timer); timer = 0; } };
        fly.onmouseleave = () => { timer = w.setTimeout(closeFly, 180); };
      };
      for (const it of spec) {
        if (it.kind === "sep") { el("div", "pop-sep", null, pop); continue; }
        if (it.kind === "title") { el("div", "pop-title", it.label, pop); continue; }
        const row = el("button", "pop-item", "", pop);
        if (it.items) {
          row.innerHTML = `<span style="flex:1;text-align:left">${it.label}</span>${it.hint ? `<span style="color:#94A3B8;font-size:10px;margin-right:6px">${it.hint}</span>` : ""}<span style="color:#94A3B8">\u25B8</span>`;
          row.onmouseenter = () => { timer = w.setTimeout(() => openFly(row, it.items), 220); };
          row.onmouseleave = () => { if (timer) { clearTimeout(timer); timer = 0; } };
          // El click también abre: el mouse no es la única mano, y el teclado necesita foco.
          row.onclick = () => openFly(row, it.items);
        } else {
          row.innerHTML = `<span style="min-width:15px;display:inline-block">${cascadeMark(it)}</span><span style="flex:1">${it.label}</span>${it.hint ? `<span style="color:#94A3B8;font-size:10px">${it.hint}</span>` : ""}`;
          row.onclick = () => { closeFly(); it.pick(); };
        }
      }
    }, { anchor: anchorEl });
  }

  // S23: cambiar el modo de color es una decisión de vista, no de dato: repinta y listo.
  // El toast es el mismo recurso que ya usa el resto de la app: confirma qué se activó,
  // porque el cambio ocurre en el mapa y desde un atajo no hay menú que lo muestre.
  function setColorBy(mode) {
    state.colorBy = mode;
    styleCache = new WeakMap();
    markDirty();
    refreshAll();
    closePopover();
    const opt = COLOR_BY_OPTIONS.find((o) => o.id === mode);
    showToast(`Color por: ${opt ? opt.label : mode}`);
  }

  // R21·C4 — leyenda del modo de color activo. Qué entradas, cuántos y en qué orden lo decide
  // buildLegend (puro, probado); el color de cada punto sale de getPointColor, el mismo que
  // pinta el mapa. Sólo se vuelve a dibujar cuando algo cambió.
  const legendCatalog = () => {
    const pick = (items) => items.filter((x) => isHex(x.color)).map((x) => ({ label: x.name, color: x.color }));
    if (state.colorBy === "zone") return pick([...state.zones.values()]);
    if (state.colorBy === "supervisor") return pick([...state.supervisors.values()]);
    if (state.colorBy === "estado") return pick([...state.statuses.values()]);
    return [];
  };
  let legendSig = "";
  function renderLegend() {
    if (!legend) return;
    if (state.legendMode === "oculta") {
      legend.classList.add("hidden");
      legendSig = "";
      return;
    }
    const opt = COLOR_BY_OPTIONS.find((o) => o.id === state.colorBy) || COLOR_BY_OPTIONS[0];
    const entries = LEGEND_CORE.buildLegend({
      features: getFilteredPoints(),
      getColor: getPointColor,
      catalog: legendCatalog(),
      openingColor: state.colorBy === "propio" ? null : OPENING_COLOR,
      unassignedColor: UNASSIGNED_ZONE_COLOR,
      unassignedLabel: opt.unassigned
    });
    legend.classList.toggle("hidden", entries.length === 0);
    const sig = `${state.legendMode}|${state.colorBy}|${entries.map((e) => `${e.color}:${e.label}:${e.count}`).join(",")}`;
    if (sig === legendSig) return;
    legendSig = sig;
    legend.replaceChildren();
    legend.classList.toggle("folded", state.legendMode === "plegada");
    const head = el("button", "legend-head", "", legend);
    head.type = "button";
    if (state.legendMode === "plegada") {
      // Una línea de puntos de color; el detalle queda en el title y en un clic.
      for (const e of entries) el("span", "dot", "", head).style.background = e.color;
      head.title = `Leyenda · ${opt.label}: ${entries.map((e) => `${e.label} ${e.count}`).join(" · ")} (clic: desplegar · L: ocultar)`;
      head.setAttribute("aria-label", head.title);
      head.onclick = () => setLegendMode("normal");
      return;
    }
    el("span", "", opt.label, head);
    labelBtn(head, "Plegar la leyenda (L)");
    head.onclick = () => setLegendMode("plegada");
    const close = el("button", "legend-close", "×", legend);
    close.type = "button";
    labelBtn(close, "Ocultar la leyenda (se reactiva con L o desde Vista)");
    close.onclick = () => setLegendMode("oculta");
    for (const e of entries) {
      const row = el("div", "legend-row", "", legend);
      el("span", "dot", "", row).style.background = e.color;
      const label = el("span", "legend-label", e.label, row);
      label.title = e.label;
      el("span", "legend-count", String(e.count), row);
    }
  }

  function setLegendMode(mode) {
    state.legendMode = LEGEND_CORE.normalizeLegendMode(mode);
    try { w.localStorage.setItem(LEGEND_STORAGE_KEY, state.legendMode); } catch (_) {}
    closePopover();
    renderLegend();
    showToast(`Leyenda de colores: ${LEGEND_MODE_LABELS[state.legendMode]}`);
  }

  function setLabelContent(mode) {
    state.labelContent = mode;
    styleCache = new WeakMap();
    markDirty();
    refreshAll();
    closePopover();
    const opt = LABEL_CONTENT_OPTIONS.find((o) => o.id === mode);
    showToast(`Texto en el mapa: ${opt ? opt.label : mode}`);
  }

  function setLabelMode(mode) {
    state.labelMode = mode;
    styleCache = new WeakMap();
    markDirty();
    refreshAll();
    closePopover();
  }

  btnVista.onclick = () => {
    openCascade(btnVista, [
      { kind: "check", label: "Pines de postes", hint: "H", active: !state.hidePoles, pick: () => { toggleHidePoles(); closePopover(); } },
      { kind: "check", label: "Vista tabla", hint: "V", active: Boolean(tableView), pick: () => { toggleTableView(); closePopover(); } },
      { kind: "sep" },
      { kind: "title", label: "Aspecto del punto" },
      { label: "Color por", hint: "Alt+1..4", items: COLOR_BY_OPTIONS.map((o) => ({ kind: "radio", label: o.label, hint: o.hint, active: state.colorBy === o.id, pick: () => setColorBy(o.id) })) },
      { label: "Leyenda de colores", hint: "L", items: LEGEND_CORE.LEGEND_MODES.map((m) => ({ kind: "radio", label: LEGEND_MODE_LABELS[m], active: state.legendMode === m, pick: () => setLegendMode(m) })) },
      { label: "Texto en el mapa", hint: "Alt+Shift+1..4", items: LABEL_CONTENT_OPTIONS.map((o) => ({ kind: "radio", label: o.label, hint: o.hint, active: state.labelContent === o.id, pick: () => setLabelContent(o.id) })) },
      { label: "Visibilidad de etiquetas", items: [
        { kind: "radio", label: "Al acercar zoom", active: state.labelMode === "cerca", pick: () => setLabelMode("cerca") },
        { kind: "radio", label: "Siempre visibles", active: state.labelMode === "siempre", pick: () => setLabelMode("siempre") },
        { kind: "radio", label: "Ocultar etiquetas", active: state.labelMode === "ninguna", pick: () => setLabelMode("ninguna") }
      ] },
      { kind: "sep" },
      { kind: "title", label: "Capas y base del mapa" },
      { label: "Red", items: [
        { kind: "check", label: "Vectores de tramos MT (A→B)", active: state.showSpans, pick: () => { state.showSpans = !state.showSpans; rebuildOverlayLayers(); closePopover(); } },
        { kind: "check", label: "Línea secuencial de ruta (1→2→3)", active: state.showRoute, pick: () => { state.showRoute = !state.showRoute; rebuildOverlayLayers(); closePopover(); } },
        { kind: "check", label: "Rayos a aperturas vinculadas", active: state.showLinks, pick: () => { state.showLinks = !state.showLinks; rebuildOverlayLayers(); closePopover(); } }
      ] },
      { label: "Polígonos de zona", items: [
        { kind: "check", label: "Mostrar polígonos en el mapa (D / T / F)", active: state.showHulls, pick: () => { state.showHulls = !state.showHulls; rebuildOverlayLayers(); closePopover(); } },
        { kind: "sep" },
        { label: "Administrar zonas y polígonos…", pick: () => { closePopover(); openZonePolygons(); } }
      ] },
      { label: "Base", items: [
        { kind: "radio", label: "Detalle WMTS original", active: state.mtbtDetail === 0, pick: () => { setMtBtDetail(0); closePopover(); } },
        { kind: "radio", label: "Detalle WMTS +1", active: state.mtbtDetail === 1, pick: () => { setMtBtDetail(1); closePopover(); } },
        { kind: "radio", label: "Detalle WMTS +2", active: state.mtbtDetail === 2, pick: () => { setMtBtDetail(2); closePopover(); } },
        { kind: "radio", label: "Detalle WMTS +3", active: state.mtbtDetail === 3, pick: () => { setMtBtDetail(3); closePopover(); } },
        { kind: "sep" },
        { kind: "check", label: "Resaltar red MT/BT (alto contraste)", active: state.highlightNetwork, pick: () => { setNetworkHighlight(!state.highlightNetwork); closePopover(); } }
      ] }
    ]);
  };

  btnAnalysisMt.onclick = () => {
    const r = btnAnalysisMt.getBoundingClientRect();
    showPopoverAt(r.left, r.bottom + 6, (pop) => {
      const selCount = state.selected.size;
      const scopeTxt = selCount > 0 ? `${selCount} seleccionados` : "vista / proyecto actual";
      el("div", "pop-title", "Operaciones de Análisis MT", pop);
      addMenuBtn(pop, "zap", `Analizar tramos, aperturas y remates (${scopeTxt})`, () => { closePopover(); runMtNetworkDiscovery(); });
      addMenuBtn(pop, "refresh", selCount > 0 ? `Sincronizar ${selCount} seleccionados con GNAT` : "Sincronizar todos los puntos con GNAT", () => {
        closePopover();
        const list = selCount > 0 ? selectedVisibleIndices().map(i => state.points[i]).filter(Boolean) : [...state.points];
        enqueueGnatMetadataSync(list, true);
      }, { disabled: state.points.length === 0 });
      el("div", "pop-sep", null, pop);
      addMenuBtn(pop, "trash", "Limpiar vectores MT trazados", () => {
        closePopover();
        state.spans = [];
        state.graphNodes = [];
        rebuildOverlayLayers();
        markDirty();
        showToast("Vectores de tramos MT limpiados.");
      }, { disabled: state.spans.length === 0 && state.graphNodes.length === 0 });
    }, { anchor: btnAnalysisMt });
  };

  // =========================================================================
  // 14. INTERACCIÓN CON EL MAPA OPENLAYERS
  // =========================================================================
  function setCursorMode(mode, bannerMsg = "") {
    state.cursorMode = mode;
    btnModeNav.classList.toggle("active", mode === "nav");
    btnModeBox.classList.toggle("active", mode === "box");
    btnModeAdd.classList.toggle("active", mode === "add" || mode === "link-opening");
    btnModePoly.classList.toggle("active", mode === "edit-poly" || mode === "draw-poly");

    if (viewportEl) {
      viewportEl.style.cursor = (mode === "add" || mode === "link-opening" || mode === "draw-poly" || mode === "box")
        ? "crosshair" : "";
    }

    if (dragBoxInteraction) {
      map.removeInteraction(dragBoxInteraction);
      dragBoxInteraction = null;
    }

    if (ol.interaction?.DragBox && mode !== "edit-poly" && mode !== "draw-poly") {
      dragBoxInteraction = new ol.interaction.DragBox({
        condition: mode === "box"
          ? () => true
          : (ol.events?.condition?.shiftKeyOnly || ((e) => e.originalEvent?.shiftKey))
      });
      dragBoxInteraction.on("boxend", () => {
        const extent = dragBoxInteraction.getGeometry().getExtent();
        const visible = new Set(getFilteredPoints());
        let added = 0;
        state.points.forEach((f, idx) => {
          if (!visible.has(f)) return;
          const xy = getFeatureCoordinates(f);
          if (!xy) return;
          if (xy[0] >= extent[0] && xy[0] <= extent[2] && xy[1] >= extent[1] && xy[1] <= extent[3]) {
            state.selected.add(idx);
            added++;
          }
        });
        renderTable();
        rebuildOverlayLayers();
        if (added) showToast(`${added} punto(s) seleccionado(s).`);
        if (mode === "box") setCursorMode("nav");
      });
      map.addInteraction(dragBoxInteraction);
    }

    if (bannerMsg) {
      modeBannerText.textContent = bannerMsg;
      modeBanner.classList.remove("hidden");
    } else {
      modeBanner.classList.add("hidden");
    }
  }

  function startLinkOpeningMode(indices) {
    state.pendingLinkIndices = indices;
    setCursorMode("link-opening", `Haz clic en una apertura (✕) o en un punto vacío para vincular ${indices.length} elemento(s)`);
  }


  const onMapSingleClick = (evt) => {
    closePopover();
    if (state.cursorMode === "draw-poly") {
      const [lon, lat] = ol.proj.toLonLat(evt.coordinate, map.getView().getProjection());
      state.drawingCoords.push([Number(lon.toFixed(7)), Number(lat.toFixed(7))]);
      rebuildOverlayLayers();
      return;
    }
    if (state.cursorMode === "edit-poly") {
      return;
    }

    if (state.cursorMode === "add") {
      openDropPointPopover(evt.pixel, evt.coordinate, false);
      return;
    }

    if (state.cursorMode === "link-opening") {
      let hitOpening = null;
      map.forEachFeatureAtPixel(evt.pixel, (feat, layer) => {
        if (layer === vectorLayer && feat.get("tipo") === "APERTURA") {
          hitOpening = feat;
          return true;
        }
      });
      if (hitOpening) {
        const apId = String(hitOpening.get("id"));
        let count = 0;
        for (const idx of state.pendingLinkIndices) {
          const f = state.points[idx];
          if (f && f.get("tipo") !== "APERTURA") {
            const cur = Array.isArray(f.get("aperturasIds")) ? f.get("aperturasIds") : [];
            if (!cur.includes(apId)) f.set("aperturasIds", [...cur, apId]);
            count++;
          }
        }
        state.pendingLinkIndices = [];
        setCursorMode("nav");
        markDirty();
        refreshAll();
        showToast(`${count} poste(s) vinculados a apertura ${getPointCode(hitOpening)}.`);
      } else {
        openDropPointPopover(evt.pixel, evt.coordinate, true);
      }
      return;
    }

    if (state.hidePoles) return;
    let hitFeature = null;
    map.forEachFeatureAtPixel(evt.pixel, (feat, layer) => {
      if (layer === vectorLayer) {
        hitFeature = feat;
        return true;
      }
    });
    if (hitFeature) {
      const idx = state.points.indexOf(hitFeature);
      if (idx >= 0) {
        if (evt.originalEvent?.ctrlKey || evt.originalEvent?.metaKey) {
          if (state.selected.has(idx)) state.selected.delete(idx);
          else state.selected.add(idx);
          renderTable();
          rebuildOverlayLayers();
        } else {
          state.focused = idx;
          renderTable();
          rebuildOverlayLayers();
          tbody.querySelector(`tr[data-idx="${idx}"]`)?.scrollIntoView({ block: "nearest" });
        }
      }
    }
  };

  const onMapContextMenu = (ev) => {
    const pixel = map.getEventPixel(ev);

    if (state.hidePoles) return;
    let hit = null;
    map.forEachFeatureAtPixel(pixel, (feat, layer) => {
      if (layer === vectorLayer) {
        hit = feat;
        return true;
      }
    });
    if (!hit) return;
    ev.preventDefault();
    const idx = state.points.indexOf(hit);
    if (idx < 0) return;
    if (!state.selected.has(idx)) {
      state.selected.clear();
      state.selected.add(idx);
      renderTable();
      rebuildOverlayLayers();
    }
    openContextMenu(ev.clientX, ev.clientY, idx);
  };

  map.on("singleclick", onMapSingleClick);
  viewportEl?.addEventListener("contextmenu", onMapContextMenu);

  function openDropPointPopover(pixel, coordinate, forceOpening) {
    closeAllLayers("form");
    const mapRect = viewportEl.getBoundingClientRect();
    const form = el("div", "pin-form");
    form.style.left = Math.min(mapRect.left + pixel[0] + 10, w.innerWidth - 295) + "px";
    form.style.top = Math.min(mapRect.top + pixel[1] + 10, w.innerHeight - 260) + "px";

    el("strong", "", forceOpening ? "Nueva apertura vinculada" : "Nuevo elemento en mapa", form);
    if (forceOpening && state.pendingLinkIndices.length) {
      const sub = el("div", "", `Se vinculará a ${state.pendingLinkIndices.length} poste(s) seleccionado(s).`, form);
      sub.style.cssText = "font-size:11px;color:#2563EB;font-weight:600;";
    }
    const inpCode = el("input", "", null, form);
    inpCode.type = "text";
    inpCode.placeholder = forceOpening ? "Código apertura (ej. FF8171)" : "Detectando poste GNAT...";

    const gnatHint = el("div", "", "Consultando poste en GNAT...", form);
    gnatHint.style.cssText = "font-size:11px;color:#475569;min-height:14px;";

    const selType = el("select", "", null, form);
    [["PUNTO", "Poste / Punto"], ["APERTURA", "Apertura (✕ roja)"]].forEach(([v, t]) => {
      const o = el("option", "", t, selType); o.value = v;
    });
    selType.value = forceOpening ? "APERTURA" : "PUNTO";
    selType.disabled = forceOpening;

    const lblZ = el("label", "", forceOpening ? "Zona de la apertura (opcional · por defecto D):" : "Zona del punto (opcional):", form);
    lblZ.style.cssText = "font-size:11px;color:#475569;font-weight:600;margin-top:2px;";
    const selZone = el("select", "", null, form);
    const optNone = el("option", "", "— Sin zona (solo vinculada)", selZone);
    optNone.value = "";
    for (const z of state.zones.values()) {
      const o = el("option", "", `${z.id} · ${z.name}`, selZone);
      o.value = z.id;
    }
    selZone.value = forceOpening ? "D" : "T";

    let userTyped = false;
    let snappedLonLat = ol.proj.toLonLat(coordinate, map.getView().getProjection());
    let detectedSsee = "";
    let detectedProtId = "";
    inpCode.addEventListener("input", () => { userTyped = true; });

    // Autocompletar código y coordenada exacta desde GNAT bajo el clic
    (async () => {
      try {
        const info = await inspectPoleNeighborhoodInGnat("", snappedLonLat);
        const foundCode = info.detectedPoleCode || info.devices[0]?.code || "";
        if (info.sseeList[0]) detectedSsee = `SSEE ${info.sseeList[0]}`;
        if (foundCode) {
          if (!userTyped) inpCode.value = foundCode;
          const isOpClick = Boolean(forceOpening || info.devices.length > 0);
          const exact = await resolveCodeInGnat(foundCode, true, isOpClick, { nearLonLat: snappedLonLat });
          if (exact?.lonlat) snappedLonLat = exact.lonlat;
          if (exact?.protId) detectedProtId = exact.protId;
          const extra = info.devices.length
            ? ` · ${info.devices[0].type}`
            : detectedSsee ? ` · ${detectedSsee}` : "";
          gnatHint.textContent = `✓ GNAT: ${foundCode}${extra}`;
          gnatHint.style.color = "#15803D";
          if (!forceOpening && info.devices.length > 0) {
            selType.value = "APERTURA";
            selZone.value = "D";
          }
        } else {
          gnatHint.textContent = "Sin poste detectado en ese punto (ingresa el código manual).";
          inpCode.placeholder = "Código poste (ej. FAG8781)";
        }
      } catch (_) {
        gnatHint.textContent = "";
        inpCode.placeholder = "Código poste (ej. FAG8781)";
      }
    })();

    const btnRow = el("div", "", null, form);
    btnRow.style.cssText = "display:flex;gap:6px;justify-content:flex-end;";
    const bCancel = el("button", "btn-outline", "Cancelar", btnRow);
    const bSave = el("button", "btn-primary", "Crear", btnRow);

    // Capa de la pila (R27): Esc la cancela; no tiene Escape propio. Un clic afuera no la cierra (se sigue tocando el mapa).
    const layer = openLayer({
      kind: "form",
      transient: false,
      contains: (path) => path.includes(form),
      close: () => {
        form.remove();
        state.pendingLinkIndices = [];
        setCursorMode("nav");
      },
    });
    const cleanup = () => closeLayer(layer);

    const submit = () => {
      const code = inpCode.value.trim() || "Sin código";
      const feat = upsertPointOnMap({
        codigo: code,
        lonlat: snappedLonLat,
        tipo: selType.value,
        bloqueId: selZone.value,
        bloques: selZone.value ? [selZone.value] : [],
        sseeCode: detectedSsee,
        proteccionTipo: detectedProtId,
        origin: "user"
      });
      if (forceOpening && state.pendingLinkIndices.length) {
        const newId = String(feat.get("id"));
        for (const idx of state.pendingLinkIndices) {
          const p = state.points[idx];
          if (p && p.get("tipo") !== "APERTURA") {
            const cur = Array.isArray(p.get("aperturasIds")) ? p.get("aperturasIds") : [];
            p.set("aperturasIds", [...cur, newId]);
          }
        }
      }
      ensureVectorLayer();
      markDirty();
      refreshAll();
      cleanup();
    };

    bCancel.onclick = cleanup;
    bSave.onclick = submit;
    inpCode.onkeydown = (ev) => {
      if (ev.key === "Enter") submit();
    };
    w.setTimeout(() => inpCode.focus(), 20);
  }

  btnModeNav.onclick = () => setCursorMode("nav");
  btnModeBox.onclick = () => setCursorMode("box", "Arrastra un rectángulo sobre el mapa para seleccionar puntos");
  btnModeAdd.onclick = () => setCursorMode("add", "Haz clic en el mapa para ubicar el nuevo punto");
  btnModePoly.onclick = () => {
    if (state.cursorMode === "edit-poly" || state.cursorMode === "draw-poly") {
      finishPolygonDrawMode();
    } else {
      startPolygonEditMode(null);
    }
  };
  modeBannerAction.onclick = () => {
    if (state.cursorMode === "draw-poly") finishPolygonDrawMode();
    else {
      state.pendingLinkIndices = [];
      state.editingZoneId = null;
      setCursorMode("nav");
      rebuildOverlayLayers();
    }
  };

  // =========================================================================
  // 15. CARGA DE ARCHIVOS (KMZ, JSON, PRESET PT-263781, CSV) Y PORTAPAPELES
  // =========================================================================
  async function readKmzBytes(ab) {
    const v = new DataView(ab);
    let end = -1;
    for (let i = ab.byteLength - 22; i >= Math.max(0, ab.byteLength - 65557); --i) {
      if (v.getUint32(i, true) === 0x06054b50) { end = i; break; }
    }
    if (end < 0) throw Error("Índice ZIP no válido.");
    const total = v.getUint16(end + 10, true);
    let p = v.getUint32(end + 16, true);
    const list = [];
    for (let i = 0; i < total; i++) {
      const metodo = v.getUint16(p + 10, true);
      const comp = v.getUint32(p + 20, true);
      const nl = v.getUint16(p + 28, true);
      const el = v.getUint16(p + 30, true);
      const cl = v.getUint16(p + 32, true);
      const loc = v.getUint32(p + 42, true);
      const nombre = new TextDecoder().decode(new Uint8Array(ab, p + 46, nl));
      if (nombre.toLowerCase().endsWith(".kml") && !nombre.startsWith("__MACOSX/")) {
        list.push({ nombre, metodo, comp, loc });
      }
      p += 46 + nl + el + cl;
    }
    list.sort((a, b) => Number(b.nombre.toLowerCase().endsWith("doc.kml")) - Number(a.nombre.toLowerCase().endsWith("doc.kml")));
    const a = list[0];
    if (!a) throw Error("El KMZ no contiene ningún KML.");
    const inicio = a.loc + 30 + v.getUint16(a.loc + 26, true) + v.getUint16(a.loc + 28, true);
    const bytes = new Uint8Array(ab, inicio, a.comp);
    if (a.metodo === 0) return new TextDecoder().decode(bytes);
    const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream("deflate-raw"));
    return new TextDecoder().decode(await new Response(stream).arrayBuffer());
  }

  function extractGeoms(g) {
    if (!g) return [];
    const t = g.getType();
    if (t === "Point") return [g.getCoordinates()];
    if (t === "MultiPoint") return g.getCoordinates();
    if (t === "GeometryCollection") return g.getGeometries().flatMap(extractGeoms);
    return [];
  }

  function loadProjectData(data, { undo = false } = {}) {
    // R23·T23f: abrir o crear un proyecto deja «Postes de red» apagado (la bandera no se guarda en
    // el proyecto). Deshacer no es abrir uno: conserva lo que el humano encendió.
    if (!undo) state.showNetworkPoles = false;
    state.viewReturn = null; // los índices cambian con el proyecto
    state.zones.clear();
    for (const [id, def] of [
      ["D", { id: "D", name: "Zona desconectada (D)", color: ZONE_D_COLOR, customRing: null }],
      ["T", { id: "T", name: "Zona de trabajo (T)", color: "#00C853", customRing: null }],
      ["F", { id: "F", name: "Punto de faenas (F)", color: "#FF6D00", customRing: null }]
    ]) {
      state.zones.set(id, def);
    }

    let idx = 0;
    for (const b of data.bloques || []) {
      const color = isHex(b.color) ? b.color : HIGH_CONTRAST_PALETTE[idx % HIGH_CONTRAST_PALETTE.length];
      state.zones.set(b.id, {
        id: b.id,
        name: b.nombre || b.id,
        color,
        customRing: Array.isArray(b.customRing) ? b.customRing : null
      });
      idx++;
    }
    // Compatibilidad con campo legacy `data.zona.outline`
    if (Array.isArray(data?.zona?.outline) && data.zona.outline.length >= 3 && state.zones.has("D")) {
      state.zones.get("D").customRing = data.zona.outline;
    }

    if (Array.isArray(data.supervisors) && data.supervisors.length) {
      state.supervisors.clear();
      for (const s of data.supervisors) {
        if (s?.id) state.supervisors.set(s.id, { ...s });
      }
    } else {
      state.supervisors = new Map(DEFAULT_SUPERVISORS.map(s => [s.id, { ...s }]));
    }
    state.multiSupervisorEnabled = Boolean(data.multiSupervisorEnabled);
    // Las columnas ocultas son preferencia del proyecto: se validan contra la lista
    // vigente para que una columna renombrada o retirada no quede como id fantasma.
    state.hiddenColumns = new Set(
      Array.isArray(data.hiddenColumns)
        ? data.hiddenColumns.filter(id => TABLE_COLUMNS.some(c => c.id === id && c.id !== "check"))
        : defaultHiddenColumns()
    );
    state.columnOrder = Array.isArray(data.columnOrder) && data.columnOrder.length
      ? (() => {
          const known = new Set(TABLE_COLUMNS.map(c => c.id));
          const kept = data.columnOrder.filter(id => known.has(id));
          for (const c of TABLE_COLUMNS) if (!kept.includes(c.id)) kept.push(c.id);
          return kept;
        })()
      : TABLE_COLUMNS.map(c => c.id);
    if (Array.isArray(data.statuses) && data.statuses.length) {
      state.statuses.clear();
      for (const st of data.statuses) {
        if (st?.id) state.statuses.set(st.id, { ...st });
      }
    }
    state.spans = Array.isArray(data.spans) ? data.spans : [];
    state.graphNodes = Array.isArray(data.graphNodes) ? data.graphNodes : [];
    refreshNetworkCache();

    const feats = (data.registros || []).map(r => {
      const sid = r.supervisorId || LEGACY_COLOR_TO_SUP[r.supervisorColor] || "default";
      const zId = String(r.bloqueId || "");
      return new ol.Feature({
        geometry: new ol.geom.Point(ol.proj.fromLonLat([Number(r.longitud), Number(r.latitud)], map.getView().getProjection())),
        id: String(r.id),
        numero: Number(r.numero),
        tipo: r.tipo || "PUNTO",
        codigo: String(r.codigo || ""),
        supervisorId: sid,
        bloqueId: zId,
        bloques: Array.isArray(r.bloques) ? r.bloques : (zId ? [zId] : []),
        aperturasIds: Array.isArray(r.aperturasIds) ? r.aperturasIds : [],
        tipoEquipo: String(r.tipoEquipo || ""),
        rolPT: String(r.rolPT || r.rol || ""),
        accionPT: String(r.accionPT || ""),
        esRemate: Boolean(r.esRemate),
        esIntermedio: Boolean(r.esIntermedio),
        sseeCode: r.sseeCode || "",
        codigoTerreno: String(r.codigoTerreno || ""),
        estadoEjec: String(r.estadoEjec || "pendiente"),
        proteccionTipo: String(r.proteccionTipo || mapProtectionFromText(r.tipoEquipo) || (r.sseeCode ? "DF_XS" : "")),
        eptTipo: String(r.eptTipo || (/ept/i.test(r.tipoEquipo || "") ? r.tipoEquipo : "")),
        gnatMeta: r.gnatMeta || null,
        fieldMeta: r.fieldMeta && typeof r.fieldMeta === "object" ? r.fieldMeta : {},
        coordConfirmed: Boolean(r.coordConfirmed),
        syncNote: String(r.syncNote || ""),
        observaciones: Array.isArray(r.observaciones) ? r.observaciones : [],
        syncStatus: r.syncNote ? "mismatch" : "ok",
        colorPersonalizado: String(r.colorPersonalizado || "")
      });
    });

    state.projectId = data.id || newProjectId(Date.now());
    state.projectName = data.nombre || "Proyecto importado";
    projNameInput.value = state.projectName;
    state.points = feats;
    state.selected.clear();
    state.focused = -1;
    state.columnFilters.delete("sup");
    state.columnFilters.delete("estado");
    state.columnFilters.delete("zona"); // las zonas son del proyecto, como los estados
    styleCache = new WeakMap();
    ensureVectorLayer();
    refreshAll();
    if (state.points.length) fitPoints(state.points.map((_, i) => i));
    autosaveNow();
  }

  // Carga directa de un archivo Preset de Permiso de Trabajo (como pt-263781.json)
  async function loadPermitPresetData(preset) {
    closeModal();
    state.projectId = "preset-" + (preset.preset || Date.now());
    state.projectName = preset.nombre || preset.preset || "Permiso PT";
    projNameInput.value = state.projectName;
    state.showNetworkPoles = false; // R23·T23f
    state.viewReturn = null;
    state.points = [];
    state.spans = [];
        state.graphNodes = [];
    state.selected.clear();
    state.zones.get("D").customRing = null;
    state.zones.get("T").customRing = null;
    state.zones.get("F").customRing = null;

    const roles = Array.isArray(preset.roles) ? preset.roles : [];
    setCursorMode("nav", `⏳ Resolviendo ${roles.length} referencias del PT en GNAT...`);
    let resolvedCount = 0;

    for (const r of roles) {
      const code = String(r.codigo || "").trim().toUpperCase();
      if (!code) continue;
      modeBannerText.textContent = `⏳ Resolviendo ${r.rol || ""} (${code}) en GNAT...`;
      const hit = await resolveCodeInGnat(code, true);
      if (!hit?.lonlat) continue;
      resolvedCount++;

      // Clasificación fiel al PDF del PT: D = Zona desconectada, T = Zona de trabajo, F = Punto de faenas
      const rolStr = String(r.rol || "").toUpperCase();
      const zoneId = rolStr.startsWith("F") ? "F" : rolStr.startsWith("T") ? "T" : "D";
      const isOpening = String(r.tipo || "").toLowerCase() === "apertura" || String(r.estadoPT || "").toLowerCase() === "abierto";

      upsertPointOnMap({
        codigo: hit.code || code,
        lonlat: hit.lonlat,
        tipo: isOpening ? "APERTURA" : "PUNTO",
        bloqueId: zoneId,
        bloques: [zoneId],
        tipoEquipo: r.equipo || (r.estadoPT === "Aterrizado" ? "EPT" : ""),
        rolPT: rolStr,
        accionPT: r.accion || ""
      });
      ensureVectorLayer();
      refreshAll();
    }

    setCursorMode("nav");
    if (state.points.length) {
      fitPoints(state.points.map((_, i) => i));
      // Ejecutar automáticamente el trazado de tramos MT, aperturas y remates
      await runMtNetworkDiscovery();
    } else {
      showToast(`No se pudieron resolver las coordenadas en GNAT (${resolvedCount}/${roles.length}).`, true);
    }
  }

  async function handleSmartFile(file) {
    if (!file) return;
    try {
      const ab = await file.arrayBuffer();
      const head = new Uint8Array(ab.slice(0, 4));
      const isZip = head[0] === 0x50 && head[1] === 0x4B;

      if (isZip) {
        const kmlText = await readKmzBytes(ab);
        await parseAndRouteKml(kmlText, file.name.replace(/\.(kmz|kml)$/i, ""));
        return;
      }

      const text = new TextDecoder().decode(ab).replace(/^\ufeff/, "").trim();
      if (text.startsWith("{")) {
        const data = JSON.parse(text);
        if (data?.formato === "CentralityLocal" && Array.isArray(data.registros)) {
          loadProjectData(data);
          closeModal();
          showToast(`Proyecto "${state.projectName}" abierto (${state.points.length} registros).`);
          return;
        }
        if (Array.isArray(data?.roles) || data?.permiso) {
          await loadPermitPresetData(data);
          return;
        }
      }

      if (text.includes("<kml") || text.includes("<Placemark")) {
        await parseAndRouteKml(text, file.name.replace(/\.(kmz|kml)$/i, ""));
        return;
      }

      const lines = text.split(/\r?\n/).filter(l => l.trim());
      if (lines.length >= 2 && (lines[0].includes(";") || lines[0].includes(","))) {
        const sep = lines[0].includes(";") ? ";" : ",";
        const cols = lines[0].split(sep).map(c => c.trim().replace(/^"|"$/g, "").toLowerCase());
        const lonIdx = cols.findIndex(c => c.includes("long"));
        const latIdx = cols.findIndex(c => c.includes("lat"));
        const codeIdx = cols.findIndex(c => c.includes("subest") || c.includes("cod"));
        if (lonIdx >= 0 && latIdx >= 0) {
          for (let i = 1; i < lines.length; i++) {
            const parts = lines[i].split(sep).map(s => s.trim().replace(/^"|"$/g, ""));
            const lon = Number(String(parts[lonIdx] || "").replace(",", "."));
            const lat = Number(String(parts[latIdx] || "").replace(",", "."));
            if (!Number.isFinite(lon) || !Number.isFinite(lat)) continue;
            upsertPointOnMap({
              codigo: String(parts[codeIdx] || `P-${i}`),
              lonlat: [lon, lat],
              tipo: "PUNTO",
              bloqueId: "T",
              bloques: ["T"]
            });
          }
          ensureVectorLayer();
          refreshAll();
          fitPoints(state.points.map((_, i) => i));
          closeModal();
          autosaveNow();
          return;
        }
      }

      throw Error("Formato no reconocido. Usa KMZ, KML, Proyecto JSON, Preset PT o CSV.");
    } catch (e) {
      showToast("Error al abrir: " + e.message, true);
    } finally {
      hiddenFileInput.value = "";
    }
  }

  async function parseAndRouteKml(kmlText, baseName) {
    const xml = new DOMParser().parseFromString(kmlText, "application/xml");
    if (xml.querySelector("parsererror")) throw Error("El KML interno no es XML válido.");
    const fmt = new ol.format.KML({ extractStyles: false, showPointNames: false });
    const rawFeats = fmt.readFeatures(kmlText, {
      dataProjection: "EPSG:4326",
      featureProjection: map.getView().getProjection()
    });
    const proj = map.getView().getProjection();
    let count = 0;
    for (const orig of rawFeats) {
      const code = String(orig.get("name") || "").trim() || `P-${count + 1}`;
      for (const xy of extractGeoms(orig.getGeometry())) {
        if (!xy.every(Number.isFinite)) continue;
        const [lon, lat] = ol.proj.toLonLat(xy, proj);
        upsertPointOnMap({ codigo: code, lonlat: [lon, lat], tipo: "PUNTO", bloqueId: "T", bloques: ["T"] });
        count++;
      }
    }
    if (!count) throw Error("El archivo KMZ/KML no contiene puntos.");
    state.projectName = baseName || state.projectName;
    projNameInput.value = state.projectName;
    ensureVectorLayer();
    refreshAll();
    fitPoints(state.points.map((_, i) => i));
    closeModal();
    autosaveNow();
    showToast(`${count} punto(s) cargados desde KMZ.`);
  }

  hiddenFileInput.onchange = () => handleSmartFile(hiddenFileInput.files?.[0]);

  function downloadBlob(name, content, mime) {
    const url = w.URL.createObjectURL(new Blob([content], { type: mime }));
    const a = doc.createElement("a");
    a.href = url;
    a.download = name;
    doc.body.appendChild(a);
    a.click();
    a.remove();
    w.setTimeout(() => w.URL.revokeObjectURL(url), 2000);
  }

  function crc32Bytes(u8) {
    let c = 0xffffffff;
    for (let i = 0; i < u8.length; i++) {
      c ^= u8[i];
      for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (c & 1 ? 0xedb88320 : 0);
    }
    return (c ^ 0xffffffff) >>> 0;
  }

  function buildSingleFileZipBlob(filename, contentBytes) {
    const nameBytes = new TextEncoder().encode(filename);
    const crc = crc32Bytes(contentBytes);
    const size = contentBytes.length;
    const lfh = new Uint8Array(30 + nameBytes.length);
    const lv = new DataView(lfh.buffer);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(4, 20, true);
    lv.setUint32(14, crc, true);
    lv.setUint32(18, size, true);
    lv.setUint32(22, size, true);
    lv.setUint16(26, nameBytes.length, true);
    lfh.set(nameBytes, 30);

    const cdh = new Uint8Array(46 + nameBytes.length);
    const cv = new DataView(cdh.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(4, 20, true);
    cv.setUint16(6, 20, true);
    cv.setUint32(16, crc, true);
    cv.setUint32(20, size, true);
    cv.setUint32(24, size, true);
    cv.setUint16(28, nameBytes.length, true);
    cdh.set(nameBytes, 46);

    const eocd = new Uint8Array(22);
    const ev = new DataView(eocd.buffer);
    ev.setUint32(0, 0x06054b50, true);
    ev.setUint16(8, 1, true);
    ev.setUint16(10, 1, true);
    ev.setUint32(12, cdh.length, true);
    ev.setUint32(16, lfh.length + size, true);

    return new Blob([lfh, contentBytes, cdh, eocd], { type: "application/vnd.google-earth.kmz" });
  }

  function downloadKMZ() {
    const esc = (s) => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
    const kmlColor = (hex, alpha = "ff") => {
      const m = /^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(String(hex || "#1D4ED8"));
      return m ? `${alpha}${m[3]}${m[2]}${m[1]}`.toLowerCase() : `${alpha}d84e1d`;
    };
    const proj = map.getView().getProjection();

    let zonePlacemarks = "";
    for (const z of state.zones.values()) {
      let ring = Array.isArray(z.customRing) && z.customRing.length >= 3 ? z.customRing : null;
      if (!ring) {
        const zPts = state.points.filter(f => f.getGeometry() && getPointZoneIds(f).includes(z.id)).map(f => ol.proj.toLonLat(f.getGeometry().getCoordinates(), proj));
        if (z.id === "D" && Array.isArray(state.graphNodes)) {
          for (const gn of state.graphNodes) if (Array.isArray(gn.lonlat)) zPts.push(gn.lonlat);
        }
        if (zPts.length >= 3) ring = convexHullLonLat(zPts);
      }
      if (!ring || ring.length < 3) continue;
      const closed = [...ring, ring[0]].map(c => `${c[0]},${c[1]},0`).join(" ");
      zonePlacemarks += `<Placemark><name>${esc(z.name)}</name><Style><LineStyle><color>${kmlColor(z.color, "ff")}</color><width>2.5</width></LineStyle><PolyStyle><color>${kmlColor(z.color, "33")}</color></PolyStyle></Style><Polygon><outerBoundaryIs><LinearRing><coordinates>${closed}</coordinates></LinearRing></outerBoundaryIs></Polygon></Placemark>`;
    }

    let ptPlacemarks = "";
    let rematePlacemarks = "";
    for (const f of state.points) {
      const coords = getFeatureCoordinates(f);
      if (!coords) continue;
      const [lon, lat] = ol.proj.toLonLat(coords, proj);
      const code = getPointCode(f);
      const rol = f.get("rolPT") ? `${f.get("rolPT")} · ` : "";
      const desc = `${f.get("tipoEquipo") || ""} ${f.get("sseeCode") || ""} ${f.get("accionPT") || ""}`.trim();
      const pm = `<Placemark><name>${esc(rol + code)}</name><description>${esc(desc)}</description><Point><coordinates>${lon},${lat},0</coordinates></Point></Placemark>`;
      if (f.get("esRemate")) rematePlacemarks += pm;
      else ptPlacemarks += pm;
    }

    let spanPlacemarks = "";
    for (const sp of state.spans) {
      if (!Array.isArray(sp.coords) || sp.coords.length < 2) continue;
      const cStr = sp.coords.map(c => `${c[0]},${c[1]},0`).join(" ");
      spanPlacemarks += `<Placemark><name>${esc(sp.display || `${sp.from}-${sp.to}`)}</name><Style><LineStyle><color>ff2626dc</color><width>3</width></LineStyle></Style><LineString><coordinates>${cStr}</coordinates></LineString></Placemark>`;
    }

    let interPlacemarks = "";
    const ptCodes = new Set(state.points.map(p => getPointCode(p).toUpperCase()));
    for (const gn of state.graphNodes) {
      if (!Array.isArray(gn.lonlat) || ptCodes.has(gn.code)) continue;
      const d = [gn.sseeCode, gn.coci3f ? `COCI 3F: ${gn.coci3f} kA` : ""].filter(Boolean).join(" · ");
      interPlacemarks += `<Placemark><name>${esc(gn.code)}</name><description>${esc(d)}</description><Point><coordinates>${gn.lonlat[0]},${gn.lonlat[1]},0</coordinates></Point></Placemark>`;
    }

    const kml = `<?xml version="1.0" encoding="UTF-8"?><kml xmlns="http://www.opengis.net/kml/2.2"><Document><name>${esc(state.projectName)}</name>` +
      `<Folder><name>Zonas D / T / F</name>${zonePlacemarks}</Folder>` +
      `<Folder><name>Puntos PT y Aperturas</name>${ptPlacemarks}</Folder>` +
      `<Folder><name>Remates MT</name>${rematePlacemarks}</Folder>` +
      `<Folder><name>Red MT Desconectada</name>${spanPlacemarks}</Folder>` +
      `<Folder><name>Postes Intermedios</name>${interPlacemarks}</Folder>` +
      `</Document></kml>`;

    const blob = buildSingleFileZipBlob("doc.kml", new TextEncoder().encode(kml));
    const safe = state.projectName.replace(/[^a-zA-Z0-9._-]+/g, "_") || "centrality-red-mt";
    const url = w.URL.createObjectURL(blob);
    const a = doc.createElement("a");
    a.href = url;
    a.download = safe + ".kmz";
    doc.body.appendChild(a);
    a.click();
    a.remove();
    w.setTimeout(() => w.URL.revokeObjectURL(url), 2000);
    showToast("Mapa completo exportado (.kmz).");
  }

  function downloadJSON() {
    const payload = serializeProjectPayload();
    const safe = state.projectName.replace(/[^a-zA-Z0-9._-]+/g, "_") || "centrality-proyecto";
    downloadBlob(safe + ".json", JSON.stringify(payload, null, 2), "application/json;charset=utf-8");
    showToast("Proyecto guardado en PC (.json).");
  }

  function downloadCSV() {
    const q = (v) => {
      const s = String(v ?? "");
      return /[;"\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
    };
    const cociByCode = new Map((state.graphNodes || []).map(gn => [String(gn.code || "").toUpperCase(), gn]));
    const rows = [["Categoria", "Rol", "Tipo", "Numero", "Codigo", "CodigoTerreno", "Estado", "TipoEquipo", "SSEE", "COCI_3F_kA", "Longitud", "Latitud", "Zonas_DTF", "Accion", "Observaciones"]];
    const seenCodes = new Set();
    for (const f of state.points) {
      const [lon, lat] = f.getGeometry() ? ol.proj.toLonLat(f.getGeometry().getCoordinates(), map.getView().getProjection()) : ["", ""];
      const code = getPointCode(f);
      const uCode = code.toUpperCase();
      seenCodes.add(uCode);
      const gn = cociByCode.get(uCode);
      const cat = f.get("tipo") === "APERTURA" ? "Apertura" : f.get("esRemate") ? "Remate" : f.get("esIntermedio") ? "Intermedio" : "Poste PT";
      const stName = state.statuses.get(f.get("estadoEjec") || "pendiente")?.name || "Pendiente";
      const obsStr = (Array.isArray(f.get("observaciones")) ? f.get("observaciones") : []).map(o => `[${o.at}] ${o.text}`).join(" | ");
      rows.push([
        cat,
        f.get("rolPT") || "",
        f.get("tipo") || "PUNTO",
        f.get("numero"),
        code,
        f.get("codigoTerreno") || "",
        stName,
        f.get("tipoEquipo") || "",
        f.get("sseeCode") || gn?.sseeCode || "",
        gn?.coci3f ?? "",
        lon,
        lat,
        getPointZoneIds(f).join("|"),
        f.get("accionPT") || "",
        obsStr
      ]);
    }
    let gi = 1;
    for (const gn of (state.graphNodes || [])) {
      const uCode = String(gn.code || "").toUpperCase();
      if (!uCode || seenCodes.has(uCode)) continue;
      seenCodes.add(uCode);
      rows.push([
        "Intermedio",
        `G${gi++}`,
        "INTERMEDIO",
        "",
        gn.code,
        "",
        "",
        "",
        gn.sseeCode || "",
        gn.coci3f ?? "",
        gn.lonlat?.[0] ?? "",
        gn.lonlat?.[1] ?? "",
        "D",
        "",
        ""
      ]);
    }
    const safe = state.projectName.replace(/[^a-zA-Z0-9._-]+/g, "_") || "centrality-tabla";
    downloadBlob(safe + ".csv", "\ufeff" + rows.map(r => r.map(q).join(";")).join("\r\n"), "text/csv;charset=utf-8");
    showToast(`CSV exportado (${rows.length - 1} registros incl. remates e intermedios).`);
  }

  // =========================================================================
  // 16. MODALES: INICIO, EDITAR PUNTO, BUSCADOR/PEGADO GNAT, EQUIPO, DEMO PDF
  // =========================================================================
  // La ventana es una capa de la pila (R27): se abre con openModalLayer y se cierra con closeModal; la guardia U16
  // (cambios sin guardar) la aplican por igual Esc y el clic afuera, vía closeTopLayer.
  function openModalLayer() {
    closePopover(); // un menú no queda abierto debajo de la ventana que lo reemplaza (ningún clic afuera lo cerraría)
    modalBackdrop.replaceChildren();
    modalBackdrop.classList.remove("hidden");
    if (layerOf("modal")) return; // una ventana que reemplaza a otra conserva su lugar en la pila
    openLayer({
      kind: "modal",
      transient: true,
      contains: (path) => { const card = modalBackdrop.querySelector(".modal-card"); return Boolean(card) && path.includes(card); },
      guard: () => (modalHasUnsavedChanges() ? "Hay cambios sin guardar: usá Cancelar o Guardar." : ""),
      close: hideModal,
    });
  }

  function closeModal() {
    const layer = layerOf("modal");
    if (layer) closeLayer(layer);
    else hideModal();
  }

  function hideModal() {
    modalBackdrop.classList.add("hidden");
    modalBackdrop.replaceChildren();
    // U6: el foco vuelve a quien abrió la ventana.
    const back = modalReturnFocus;
    modalReturnFocus = null;
    if (back && typeof back.focus === "function") {
      try { back.focus({ preventScroll: true }); } catch (_) {}
    }
  }

  // U6: al abrir una ventana el foco va al primer campo útil; si no hay campos,
  // a la tarjeta misma. Una sola función, ningún modal lo declara por su cuenta.
  let modalReturnFocus = null;
  function focusModalFirstField(card) {
    if (!card || card.__focused) return;
    card.__focused = true;
    const fields = [...card.querySelectorAll("input, textarea, select")]
      .filter((el) => el.type !== "hidden" && !el.disabled && el.getClientRects().length > 0);
    const target = fields[0] || card;
    if (target === card) card.tabIndex = -1;
    try { target.focus({ preventScroll: true }); } catch (_) {}
  }

  // --- Guardia de la ventana (U16) ------------------------------------------
  // La pila de capas (openLayer / closeTopLayer, más arriba) decide cuándo se cierra una capa; la ventana sólo aporta
  // su guardia: si hay cambios sin guardar no se cierra en silencio.
  function modalIsOpen() {
    return !modalBackdrop.classList.contains("hidden");
  }

  const modalFieldValues = (card) => [...card.querySelectorAll("input, textarea, select")]
    .map((el) => (el.type === "checkbox" ? String(el.checked) : String(el.value)));

  function snapshotModalInputs(card) {
    card.__initial = modalFieldValues(card);
  }

  function modalHasUnsavedChanges() {
    const card = modalBackdrop.querySelector(".modal-card");
    if (!card || !card.__initial || card.__noGuard) return false;
    const now = modalFieldValues(card);
    if (now.length !== card.__initial.length) return true;
    return now.some((v, i) => v !== card.__initial[i]);
  }

  // El estado inicial se toma cuando la ventana ya terminó de construirse, así
  // ningún modal tiene que acordarse de declararlo a mano.
  try {
    new w.MutationObserver(() => {
      const card = modalBackdrop.querySelector(".modal-card");
      if (!card) return;
      w.setTimeout(() => {
        if (!card.__initial) snapshotModalInputs(card);
        if (!card.__focused) {
          if (!modalReturnFocus) {
            // `root` es un div: el que sabe quién tiene el foco es el ShadowRoot.
            const inner = (shadow && shadow.activeElement) || null;
            const outer = doc.activeElement;
            modalReturnFocus = inner || (outer && outer !== doc.body && outer !== host ? outer : null);
          }
          focusModalFirstField(card);
        }
      }, 0);
    }).observe(modalBackdrop, { childList: true });
  } catch (_) {}

  // "Empezar en mapa vacío" no creaba nada: sólo cerraba el modal, así que el
  // proyecto anterior seguía cargado. Acá se arranca un proyecto nuevo de verdad,
  // reusando el mismo camino que usa el undo (serializeProjectPayload ↔ loadProjectData).
  function startBlankProject() {
    loadProjectData({
      version: 6,
      formato: "CentralityLocal",
      id: newProjectId(Date.now()),
      nombre: "Proyecto sin título",
      updatedAt: Date.now(),
      multiSupervisorEnabled: false,
      hiddenColumns: [...defaultHiddenColumns()],
      columnOrder: TABLE_COLUMNS.map(c => c.id),
      supervisors: [],
      statuses: [],
      bloques: [],
      spans: [],
      graphNodes: [],
      registros: []
    });
    state.undoStack = [];
    closeModal();
    showToast("Proyecto nuevo en blanco");
  }

  // ---- R19 BACKUP BEGIN ------------------------------------------------------------------
  // Respaldo absoluto (R19): exporta y restaura TODOS los almacenes de IndexedDB. Qué almacenes hay
  // se pregunta a la base (objectStoreNames); la lógica pura vive en window.__C_BACKUP_CORE.
  const BACKUP_BATCH = 2000;
  let backupRunning = false;

  async function sha256Hex(bytes) {
    const digest = await w.crypto.subtle.digest("SHA-256", bytes);
    return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
  }

  // Un lote con un cursor y su propia transacción: no se espera nada ajeno a IndexedDB dentro de ella.
  function backupReadBatch(db, storeName, afterKey, limit) {
    return new Promise((resolve, reject) => {
      const tx = db.transaction(storeName, "readonly");
      const range = afterKey === undefined ? null : w.IDBKeyRange.lowerBound(afterKey, true);
      const items = [];
      const req = tx.objectStore(storeName).openCursor(range);
      req.onsuccess = () => {
        const cur = req.result;
        if (!cur) return;
        items.push({ pk: cur.primaryKey, value: cur.value });
        if (items.length < limit) cur.continue();
      };
      tx.oncomplete = () => resolve(items);
      tx.onerror = tx.onabort = () => reject(tx.error);
    });
  }

  function backupPutBatch(db, storeName, records, inline) {
    return new Promise((resolve, reject) => {
      const tx = db.transaction(storeName, "readwrite");
      const store = tx.objectStore(storeName);
      for (const r of records) { if (inline) store.put(r.value); else store.put(r.value, r.pk); }
      tx.oncomplete = () => resolve();
      tx.onerror = tx.onabort = () => reject(tx.error);
    });
  }

  async function backupExport(ui) {
    const core = window.__C_BACKUP_CORE;
    const folderName = core.backupFolderName(new Date());
    let dir = null;
    // El selector va primero: necesita el gesto del clic, que caduca.
    if (typeof w.showDirectoryPicker === "function") {
      const root = await w.showDirectoryPicker({ mode: "readwrite" });
      dir = await root.getDirectoryHandle(folderName, { create: true });
    } else {
      showToast("Este navegador no ofrece selector de carpeta: el respaldo se baja como varios archivos.");
    }
    const writeOut = async (name, data) => {
      if (dir) return writeFileInDir(dir, name, data);
      downloadBlob(`${folderName}-${name}`, data, "application/octet-stream");
      await new Promise((r) => w.setTimeout(r, 300));
    };
    const db = await openDB();
    try {
      const names = Array.from(db.objectStoreNames);
      let total = 0;
      for (const name of names) {
        total += await new Promise((resolve) => {
          const req = db.transaction(name, "readonly").objectStore(name).count();
          req.onsuccess = () => resolve(req.result);
          req.onerror = () => resolve(0);
        });
      }
      const almacenes = {};
      let done = 0;
      let exported = 0;
      for (const name of names) {
        const keyPath = db.transaction(name, "readonly").objectStore(name).keyPath;
        const inline = keyPath !== null;
        const splitter = core.createSplitter({ store: name, maxBytes: core.MAX_FILE_BYTES, sha256: sha256Hex, writeFile: writeOut });
        const omitidos = [];
        let omitidosTotal = 0;
        let count = 0;
        let after;
        for (;;) {
          if (ui.cancelled()) throw new Error("cancelado");
          const items = await backupReadBatch(db, name, after, BACKUP_BATCH);
          if (!items.length) break;
          for (const it of items) {
            const r = core.serializeRecord(it.value, it.pk, inline);
            if (r.ok) { await splitter.push(r.line); count++; }
            else {
              omitidosTotal++;
              if (omitidos.length < core.MAX_OMITIDOS) omitidos.push({ clave: String(it.pk), motivo: r.motivo });
            }
          }
          after = items[items.length - 1].pk;
          done += items.length;
          ui.progress(`${name}: ${done} de ${total} registros`);
          if (items.length < BACKUP_BATCH) break;
        }
        const { archivos } = await splitter.finish();
        exported += count;
        almacenes[name] = { cantidad: count, llaveEnLinea: inline, clave: keyPath, archivos, omitidos, omitidosTotal };
      }
      const manifest = await core.buildManifest({
        appVersion: window.__C_VERSION || "desconocida", dbName: DB_NAME, dbVersion: db.version,
        fecha: new Date().toISOString(), almacenes
      }, sha256Hex);
      await writeOut("manifest.json", new TextEncoder().encode(JSON.stringify(manifest, null, 2)));
      const last = { fecha: manifest.fecha, registros: exported, carpeta: dir ? dir.name : "descargas" };
      await dbSaveSetting("last_backup", last);
      return { exported, omitted: Object.values(almacenes).reduce((s, a) => s + a.omitidosTotal, 0), carpeta: last.carpeta };
    } finally {
      db.close();
    }
  }

  // Elige de dónde leer: carpeta con showDirectoryPicker o, sin él, los archivos sueltos bajados.
  async function backupPickSource() {
    if (typeof w.showDirectoryPicker === "function") {
      const dir = await w.showDirectoryPicker({ mode: "read" });
      return async (name) => {
        const file = await (await dir.getFileHandle(name)).getFile();
        return new Uint8Array(await file.arrayBuffer());
      };
    }
    const files = await new Promise((resolve) => {
      const input = doc.createElement("input");
      input.type = "file";
      input.multiple = true;
      input.onchange = () => resolve(Array.from(input.files || []));
      input.click();
    });
    return async (name) => {
      const f = files.find((x) => x.name === name) || files.find((x) => x.name.endsWith(`-${name}`));
      if (!f) throw new Error("archivo no elegido");
      return new Uint8Array(await f.arrayBuffer());
    };
  }

  async function backupRestore(ui) {
    const core = window.__C_BACKUP_CORE;
    const readFile = await backupPickSource();
    const manifest = JSON.parse(new TextDecoder().decode(await readFile("manifest.json")));
    const db = await openDB();
    try {
      const appStores = Array.from(db.objectStoreNames);
      // Todo se verifica ANTES de escribir nada.
      const head = await core.verifyManifest(manifest, { sha256: sha256Hex, appDbVersion: DB_VERSION, appStores });
      if (!head.ok) return { ok: false, errors: head.errors };
      const files = await core.verifyFiles(manifest, { readFile, sha256: sha256Hex, onFile: (n) => ui.progress(`Verificando ${n}…`) });
      if (!files.ok) return { ok: false, errors: files.errors };
      const resumen = Object.entries(manifest.almacenes).map(([n, s]) => `${n}: ${s.cantidad}`).join("\n");
      if (!w.confirm(`Restaurar respaldo del ${manifest.fecha} (versión ${manifest.appVersion}):\n${resumen}\n\nMezcla: sobrescribe los registros con la misma clave y no borra nada existente. ¿Restaurar?`)) {
        return { ok: false, errors: ["cancelado antes de escribir"] };
      }
      let written = 0;
      for (const [name, s] of Object.entries(manifest.almacenes)) {
        const inline = s.llaveEnLinea !== false;
        for (const f of s.archivos) {
          const parsed = core.parseNdjson(new TextDecoder().decode(await readFile(f.nombre)), inline);
          const recs = parsed.records.map((r) => ({ value: r.value, pk: r.key }));
          for (let i = 0; i < recs.length; i += BACKUP_BATCH) {
            await backupPutBatch(db, name, recs.slice(i, i + BACKUP_BATCH), inline);
            written += Math.min(BACKUP_BATCH, recs.length - i);
            ui.progress(`Restaurando ${name}: ${written} de ${files.registros}`);
          }
        }
      }
      return { ok: true, written };
    } finally {
      db.close();
    }
  }

  function renderBackupControls(body) {
    const core = window.__C_BACKUP_CORE;
    el("div", "pop-title", "Respaldo absoluto", body);
    const row = el("div", "", null, body);
    row.style.cssText = "display:flex;gap:8px;flex-wrap:wrap;margin:4px 0;";
    const bExp = el("button", "btn-primary", "Exportar respaldo completo", row);
    const bRes = el("button", "btn-outline", "Restaurar respaldo", row);
    const bCancel = el("button", "btn-outline", "Cancelar", row);
    bCancel.style.display = "none";
    const status = el("div", "", "", body);
    status.style.cssText = "font-size:12px;margin:2px 0;white-space:pre-wrap;word-break:break-all;";
    let cancel = false;
    bCancel.onclick = () => { cancel = true; };
    const run = async (work, label) => {
      if (backupRunning) { showToast("Ya hay un respaldo en curso.", true); return; }
      backupRunning = true;
      cancel = false;
      bExp.disabled = bRes.disabled = true;
      bCancel.style.display = "";
      const ui = { cancelled: () => cancel, progress: (t) => { status.textContent = t; } };
      try {
        status.textContent = `${label}…`;
        status.textContent = await work(ui);
      } catch (err) {
        status.textContent = err && err.name === "AbortError" ? "Sin carpeta elegida: no se hizo nada."
          : err && err.message === "cancelado" ? "Cancelado: el respaldo quedó incompleto (sin manifest.json) y no sirve para restaurar."
          : `Error: ${err && err.message}`;
      } finally {
        backupRunning = false;
        bExp.disabled = bRes.disabled = false;
        bCancel.style.display = "none";
      }
    };
    bExp.onclick = () => run(async (ui) => {
      const r = await backupExport(ui);
      return `Respaldo listo en ${r.carpeta}: ${r.exported} registros${r.omitted ? ` · ${r.omitted} omitidos (no son JSON; están listados en manifest.json)` : ""}. Último respaldo: ${core.describeLastBackup({ fecha: new Date().toISOString(), registros: r.exported })}`;
    }, "Exportando");
    bRes.onclick = () => run(async (ui) => {
      const r = await backupRestore(ui);
      return r.ok ? `Restauración lista: ${r.written} registros escritos (mezcla, sin borrar).` : `No se restauró nada:\n- ${r.errors.slice(0, 10).join("\n- ")}`;
    }, "Restaurando");
  }
  // ---- R19 BACKUP END --------------------------------------------------------------------

  // R13 — Pantalla «Info». Mismo modal que el resto (modalBackdrop); lo que se pinta lo arma
  // window.__C_INFO_CORE (puro). La versión sale del manifest vía window.__C_VERSION (background.js).
  async function openInfoModal() {
    openModalLayer();
    const card = el("div", "modal-card", null, modalBackdrop);
    const head = el("div", "modal-head", null, card);
    el("h2", "", "Info · Centrality Local", head);
    const bCopy = el("button", "btn-outline", "Copiar", head);
    const bClose = el("button", "btn-outline", "Cerrar", head);
    bClose.onclick = closeModal;
    const body = el("div", "modal-body", null, card);
    el("div", "", "Leyendo almacenamiento…", body);

    const INFO = window.__C_INFO_CORE;
    const stores = {};
    for (const name of ["projects", "settings", "gnat_catalog", "gnat_objects", "gnat_history"]) stores[name] = "?";
    try {
      const db = await openDB();
      await Promise.all(Object.keys(stores).map((name) => new Promise((resolve) => {
        const req = db.transaction(name, "readonly").objectStore(name).count();
        req.onsuccess = () => { stores[name] = req.result; resolve(); };
        req.onerror = () => resolve();
      })));
    } catch (_) {}
    // R18 S5: conteo por kind y descripciones con cursor (un registro a la vez; solo se guarda `display`).
    const objKinds = { pole: 0, device: 0, other: 0 };
    const objDisplays = [];
    try {
      const db = await openDB();
      await new Promise((resolve) => {
        const req = db.transaction("gnat_objects", "readonly").objectStore("gnat_objects").openCursor();
        req.onsuccess = () => {
          const cur = req.result;
          if (!cur) return resolve();
          objKinds[cur.value.kind] = (objKinds[cur.value.kind] || 0) + 1;
          objDisplays.push(cur.value.display);
          cur.continue();
        };
        req.onerror = () => resolve();
      });
    } catch (_) {}
    const descText = INFO.descriptionTypes(objDisplays).map((x) => `${x.type}: ${x.count}`).join(" · ") || "sin datos";
    let usage = null, quota = null;
    try {
      const est = await w.navigator.storage.estimate();
      usage = est.usage; quota = est.quota;
    } catch (_) {}
    // R15: qué formas de código hay y si los códigos del proyecto están en la caché.
    const cachedCodes = networkCache.list.map((r) => r.code);
    const shapesText = INFO.codeShapes(cachedCodes).slice(0, 12).map((x) => `${x.shape}: ${x.count}`).join(" · ") || "sin datos";
    let recoveryText = "sin puntos con código";
    {
      const known = state.points.map((f) => getPointCode(f)).filter(Boolean);
      const have = new Set();
      for (const c of known) { if (await dbGetGnatCache(String(c).toUpperCase())) have.add(String(c).toUpperCase()); }
      const rec = INFO.recoveryLine(known, have);
      if (rec.total) recoveryText = `${rec.found} de ${rec.total}` + (rec.missing.length ? ` · faltan: ${rec.missing.slice(0, 8).join(", ")}${rec.missing.length > 8 ? "…" : ""}` : "");
    }
    const ua = w.navigator.userAgent || "";
    const browser = w.navigator.brave ? "Brave" : /Edg\//.test(ua) ? "Edge" : "Chrome";
    const origin = w.location.origin;

    const sections = [
      { title: "Versión", lines: [{ label: "Versión", value: window.__C_VERSION || "desconocida" }] },
      {
        title: "Almacenamiento (IndexedDB)",
        lines: [
          ...INFO.describeStorage({ dbName: DB_NAME, dbVersion: DB_VERSION, stores, usage, quota, origin }),
          INFO.describeHistory(stores.gnat_history),
          { label: "Navegador", value: browser },
          { label: "Ruta habitual", value: INFO.idbLocationHint(origin, browser) },
          { label: "Nota", value: "ruta habitual según el navegador; la extensión no puede leer el perfil" }
        ]
      },
      {
        title: "Respaldo y exportaciones",
        lines: [
          { label: "Carpeta de respaldo", value: state.backupDirHandle?.name || "ninguna" },
          { label: "Archivo de respaldo", value: backupFileName(state.projectId) },
          { label: "Último respaldo", value: window.__C_BACKUP_CORE.describeLastBackup(await dbGetSetting("last_backup")) },
          { label: "KMZ / CSV / JSON", value: "van a la carpeta de descargas del navegador" }
        ]
      },
      {
        title: "Proyecto y caché",
        lines: [
          { label: "Proyecto", value: `${state.projectId} · ${state.projectName} · ${state.points.length} punto(s)` },
          INFO.describeReview(reviewRows().length),
          { label: "Postes en caché global", value: String(stores.gnat_catalog) },
          { label: "Precarga", value: prefetch.error ? `error: ${prefetch.error}` : prefetch.running ? (prefetch.paused ? "en pausa" : "corriendo") + ` · ${prefetch.saved} guardados` : `detenida · ${prefetch.saved} guardados` },
          { label: "Fase de la precarga (consultas / diferidos)", value: prefetchProgressText() || "sin corrida en esta sesión" },
          { label: "Objetos registrados (gnat_objects)", value: `${stores.gnat_objects} · poste ${objKinds.pole} · aparato ${objKinds.device} · otros ${objKinds.other}` },
          { label: "Descripciones más frecuentes", value: descText },
          { label: "Aparatos de apertura guardados", value: prefetch.stats ? String(prefetch.stats.devices || 0) : "sin corrida en esta sesión" },
          { label: "Descartes (sin coordenada / repetidos / no postes)", value: prefetch.stats ? `${prefetch.stats.noGeo} / ${prefetch.stats.dup} / ${prefetch.stats.notPole}` : "sin corrida en esta sesión" },
          { label: "Filas fuera del prefijo (0 = la búsqueda es por prefijo)", value: prefetch.stats ? String(prefetch.stats.nonPrefix) : "sin corrida en esta sesión" },
          { label: "Caracteres aprendidos tras un dígito", value: prefetch.stats && prefetch.stats.learned.length ? prefetch.stats.learned.join(" ") : "ninguno" },
          { label: "Recuperación (códigos de tu proyecto en la caché)", value: recoveryText },
          { label: "Formas de código encontradas", value: shapesText },
          { label: "Prefijos cerrados (continúa donde quedó)", value: String(((await dbGetSetting(PREFETCH_CLOSED_KEY)) || []).length) }
        ]
      }
    ];
    const notes = INFO.groupPatchnotes(window.__C_PATCHNOTES || []);

    const plain = [];
    body.replaceChildren();
    for (const sec of sections) {
      el("div", "pop-title", sec.title, body);
      plain.push(sec.title);
      for (const l of sec.lines) {
        const row = el("div", "", null, body);
        row.style.cssText = "font-size:12px;margin:2px 0;word-break:break-all;";
        el("strong", "", l.label + ": ", row);
        row.append(l.value);
        plain.push(`  ${l.label}: ${l.value}`);
      }
    }
    renderBackupControls(body);
    el("div", "pop-title", "Notas de versión", body);
    plain.push("Notas de versión");
    if (!notes.length) { el("div", "", "Sin notas registradas.", body).style.fontSize = "12px"; plain.push("  Sin notas registradas."); }
    for (const n of notes) {
      el("strong", "", `v${n.version} · ${n.fecha}`, body).style.cssText = "display:block;font-size:12px;margin-top:6px;";
      plain.push(`  v${n.version} · ${n.fecha}`);
      for (const t of n.notas) {
        el("div", "", "• " + t, body).style.cssText = "font-size:12px;margin-left:10px;";
        plain.push(`    - ${t}`);
      }
    }
    bCopy.onclick = async () => {
      try { await navigator.clipboard.writeText(plain.join("\n")); showToast("Info copiada al portapapeles."); }
      catch (_) { showToast("No se pudo copiar.", true); }
    };
  }

  async function openStartModal() {
    openModalLayer();
    const card = el("div", "modal-card", null, modalBackdrop);
    const head = el("div", "modal-head", null, card);
    el("h2", "", "Centrality · Planificación D / T / F", head);
    const bBlank = el("button", "btn-primary", "Empezar en mapa vacío", head);
    bBlank.onclick = () => startBlankProject();

    const body = el("div", "modal-body", null, card);
    const dz = el("div", "dropzone", null, body);
    el("div", "", "📂 Arrastra aquí un KMZ, Proyecto (.json), Preset PT (ej. pt-263781.json) o CSV", dz).style.fontWeight = "700";
    el("div", "", "O haz clic para examinar archivos · También puedes cerrar y buscar códigos directo en GNAT", dz).style.cssText = "font-size:12px;color:var(--text-secondary);margin-top:4px;";
    dz.onclick = () => hiddenFileInput.click();
    dz.ondragover = (e) => { e.preventDefault(); dz.classList.add("drag"); };
    dz.ondragleave = () => dz.classList.remove("drag");
    dz.ondrop = (e) => {
      e.preventDefault();
      dz.classList.remove("drag");
      handleSmartFile(e.dataTransfer?.files?.[0]);
    };

    const recHeader = el("div", "", "Proyectos recientes (autoguardados en este navegador)", body);
    recHeader.style.cssText = "font-size:12px;font-weight:700;color:var(--text-secondary);text-transform:uppercase;margin-top:6px;";

    const recList = el("div", "", null, body);
    recList.style.cssText = "display:flex;flex-direction:column;gap:6px;";
    try {
      const projs = await dbListProjects();
      if (!projs.length) {
        el("div", "", "Sin proyectos recientes. Usa 'Empezar en mapa vacío' o importa un archivo.", recList).style.cssText = "font-size:12px;color:var(--text-secondary);";
      } else {
        for (const p of projs.slice(0, 10)) {
          const item = el("div", "recent-item", null, recList);
          const info = el("div", "", null, item);
          el("div", "", p.name, info).style.fontWeight = "600";
          const dt = new Date(p.updatedAt || Date.now()).toLocaleString("es-CL", { dateStyle: "short", timeStyle: "short" });
          el("div", "", `${p.pointCount || 0} puntos · ${dt}`, info).style.cssText = "font-size:11px;color:var(--text-secondary);";
          const bDel = el("button", "btn-outline icon-btn", "", item);
          setBtn(bDel, "trash", "", 13);
          labelBtn(bDel, "Eliminar proyecto");
          bDel.onclick = async (ev) => {
            ev.stopPropagation();
            await dbDeleteProject(p.id);
            openStartModal();
          };
          item.onclick = () => {
            loadProjectData(p.payload);
            closeModal();
            showToast(`Abierto: ${p.name}`);
          };
        }
      }
    } catch (_) {}
  }

  function openEditPointModal(idx) {
    const f = state.points[idx];
    if (!f) return;
    openModalLayer();
    const card = el("div", "modal-card", null, modalBackdrop);
    card.style.width = "min(560px, 95vw)";
    const head = el("div", "modal-head", null, card);
    const titleWrap = el("div", "", null, head);
    titleWrap.style.cssText = "display:flex;align-items:center;gap:8px;";
    el("h2", "code-mono", `${getPointCode(f)}`, titleWrap).style.fontSize = "15px";
    const stObjHead = state.statuses.get(f.get("estadoEjec") || "pendiente");
    if (stObjHead) {
      const sp = el("span", "inter-badge", stObjHead.name, titleWrap);
      sp.style.cssText = `background:${hexToRgba(stObjHead.color, 0.14)};color:${stObjHead.color};border:1px solid ${hexToRgba(stObjHead.color, 0.35)};`;
    }
    const bClose = el("button", "btn-outline icon-btn", "", head);
    labelBtn(bClose, "Cerrar");
    setBtn(bClose, "x", "", 14);
    bClose.onclick = closeModal;

    const body = el("div", "modal-body", null, card);
    const localObs = Array.isArray(f.get("observaciones")) ? f.get("observaciones").map(x => ({ ...x })) : [];

    // Tabs: Propiedades | Observaciones (N)
    const tabBar = el("div", "modal-tabs", null, body);
    const tProp = el("button", "modal-tab active", "Propiedades y GNAT", tabBar);
    const tObs = el("button", "modal-tab", `Observaciones (${localObs.length})`, tabBar);

    const paneProp = el("div", "", null, body);
    paneProp.style.cssText = "display:flex;flex-direction:column;gap:10px;";
    const paneObs = el("div", "", null, body);
    paneObs.style.cssText = "display:none;flex-direction:column;gap:8px;";

    tProp.onclick = () => { tProp.classList.add("active"); tObs.classList.remove("active"); paneProp.style.display = "flex"; paneObs.style.display = "none"; };
    tObs.onclick = () => { tObs.classList.add("active"); tProp.classList.remove("active"); paneObs.style.display = "flex"; paneProp.style.display = "none"; };

    // 1. Metadata GNAT card inside Propiedades
    const metaCard = el("div", "meta-card", null, paneProp);
    let inpSsee, selProt;
    const renderMetaCard = () => {
      metaCard.replaceChildren();
      const gm = f.get("gnatMeta") || {};
      const st = f.get("syncStatus") || "ok";
      const note = String(f.get("syncNote") || "");
      const mHead = el("div", "meta-head", null, metaCard);
      const badgeTxt = st === "loading" ? "Sincronizando con GNAT..."
        : st === "mismatch" ? "Inconsistencia detectada"
        : st === "not_found" ? "No encontrado en GNAT"
        : gm.syncedAt ? `Metadata GNAT (${gm.syncedAt})`
        : "Metadata GNAT (pendiente)";
      const lbl = el("span", "", badgeTxt, mHead);
      lbl.style.color = (st === "mismatch" || st === "not_found") ? "#B45309" : gm.syncedAt ? "#15803D" : "#475569";

      const bVerify = el("button", "btn-outline", "", mHead);
      setBtn(bVerify, "refresh", "Verificar", 12);
      bVerify.style.cssText = "padding:2px 8px;font-size:11px;";
      bVerify.onclick = async () => {
        bVerify.disabled = true;
        await syncSinglePointWithGnat(f, true);
        bVerify.disabled = false;
        renderMetaCard();
        if (inpSsee && f.get("sseeCode") && !inpSsee.value.trim()) inpSsee.value = String(f.get("sseeCode")).replace(/^SSEE\s+/i, "");
        if (selProt && f.get("proteccionTipo") && !selProt.value) selProt.value = f.get("proteccionTipo");
      };

      const bFichaHist = el("button", "btn-outline", "", mHead);
      setBtn(bFichaHist, "note", "Historial", 12);
      bFichaHist.style.cssText = "padding:2px 8px;font-size:11px;";
      bFichaHist.title = "Historial de este punto";
      bFichaHist.onclick = () => openHistoryPanel({ pointId: String(f.get("id")), pointCode: getPointCode(f) });

      const mGrid = el("div", "meta-grid", null, metaCard);
      const kv = (k, v) => {
        const box = el("div", "meta-kv", null, mGrid);
        el("div", "meta-k", k, box);
        const val = el("div", "meta-v", v || "—", box);
        val.title = String(v || "—");
      };
      const curLL = f.getGeometry() ? ol.proj.toLonLat(f.getGeometry().getCoordinates(), map.getView().getProjection()) : null;
      kv("S/E GNAT", gm.sseeCode || f.get("sseeCode") || "—");
      kv("COCI 3F", gm.coci3f != null ? `${gm.coci3f} kA` : "—");
      kv("Equipo GNAT", gm.deviceDisplay || gm.display || "—");
      kv("Poste GNAT", gm.poleCode || "—");
      kv("Dist. Excel↔GNAT", gm.distMeters != null ? `${Math.round(gm.distMeters)} m` : "—");
      kv("Coordenadas", curLL ? `${curLL[1].toFixed(5)}, ${curLL[0].toFixed(5)}` : "Sin ubicar");

      if (Array.isArray(gm.availableDevices) && gm.availableDevices.length > 1) {
        const devRow = el("div", "", null, metaCard);
        devRow.style.cssText = "display:flex;flex-wrap:wrap;align-items:center;gap:5px;padding-top:2px;";
        el("span", "", "Elegir equipo en este poste:", devRow).style.cssText = "font-size:10px;font-weight:700;color:#475569;text-transform:uppercase;";
        for (const d of gm.availableDevices) {
          const isCur = curLL && Array.isArray(d.lonlat) && haversineMeters(curLL, d.lonlat) < 3;
          const bDev = el("button", isCur ? "active-pill" : "btn-outline", d.display.replace(new RegExp("^" + getPointCode(f) + "\\s*", "i"), "").slice(0, 34), devRow);
          bDev.style.cssText = "padding:2px 7px;font-size:10.5px;";
          bDev.title = `Ubicar ✕ exactamente sobre: ${d.display}`;
          bDev.onclick = () => {
            const hist = beginHistory([f], ["geometry", "proteccionTipo"]);
            setCoordinate(f, d.lonlat, "user");
            if (d.protId) {
              f.set("proteccionTipo", d.protId);
              if (selProt) selProt.value = d.protId;
            }
            gm.deviceDisplay = d.display;
            gm.gnatLonLat = d.lonlat;
            gm.lockedDeviceId = d.surrogateId || 0;
            gm.distMeters = 0;
            gm.discrepancy = null;
            f.set("gnatMeta", gm);
            f.set("syncNote", "");
            f.set("syncStatus", "ok");
            f.set("coordConfirmed", true); // el usuario eligió: la sincronización ya no la mueve
            hist.commit({ origin: "user", action: "Ubicar sobre un equipo de GNAT" });
            ensureVectorLayer();
            markDirty();
            refreshAll();
            renderMetaCard();
            showToast(`✕ ubicada sobre: ${d.display}`);
          };
        }
      }

      if (note) {
        const alertBox = el("div", "meta-alert", null, metaCard);
        el("span", "", note, alertBox);
        if (Array.isArray(gm.gnatLonLat) && gm.gnatLonLat.length === 2) {
          const bSnap = el("button", "btn-outline", "Usar coord. GNAT", alertBox);
          bSnap.style.cssText = "padding:2px 7px;font-size:10px;white-space:nowrap;";
          bSnap.onclick = () => {
            const hist = beginHistory([f], ["geometry"]);
            setCoordinate(f, gm.gnatLonLat, "user");
            gm.distMeters = 0; gm.discrepancy = null; f.set("gnatMeta", gm); f.set("syncNote", ""); f.set("syncStatus", "ok");
            f.set("coordConfirmed", true); // el usuario eligió: la sincronización ya no la mueve
            hist.commit({ origin: "user", action: "Usar la coordenada de GNAT" });
            ensureVectorLayer(); markDirty(); refreshAll(); renderMetaCard();
            showToast("Coordenada ajustada al poste real en GNAT.");
          };
        }
      }
    };
    renderMetaCard();

    // 2. Compact 2-column form grid (fits cleanly without vertical scrolling)
    const grid = el("div", "form-grid-2col", null, paneProp);
    const mkField = (label, full = false) => {
      const box = el("div", "field-stack" + (full ? " full" : ""), null, grid);
      el("label", "", label, box);
      return box;
    };

    const fCode = mkField("Código Poste (GNAT)");
    const inpCode = el("input", "code-mono", null, fCode);
    inpCode.value = getPointCode(f);

    const fNumRol = mkField("N° / Rol PT");
    const nrRow = el("div", "", null, fNumRol);
    nrRow.style.cssText = "display:flex;gap:6px;";
    const inpNum = el("input", "", null, nrRow);
    inpNum.type = "number"; inpNum.style.width = "70px"; inpNum.value = String(f.get("numero") || "");
    const inpRol = el("input", "", null, nrRow);
    inpRol.placeholder = "Ej. T1, F1"; inpRol.value = String(f.get("rolPT") || "");

    const fSsee = mkField("Cód. Subestación (S/E)");
    inpSsee = el("input", "code-mono", null, fSsee);
    inpSsee.placeholder = "Ej. F12810 (asume DF XS)";
    inpSsee.value = String(f.get("sseeCode") || "").replace(/^SSEE\s+/i, "");

    const fTer = mkField("Código en terreno");
    const inpTer = el("input", "code-mono", null, fTer);
    inpTer.placeholder = "Buscable desde el filtro";
    inpTer.value = String(f.get("codigoTerreno") || "");

    const fSt = mkField("Estado de ejecución");
    const selSt = el("select", "", null, fSt);
    for (const st of state.statuses.values()) { const o = el("option", "", st.name, selSt); o.value = st.id; }
    selSt.value = String(f.get("estadoEjec") || "pendiente");

    const fKind = mkField("Categoría");
    const selKind = el("select", "", null, fKind);
    [["PUNTO", "Poste / Punto"], ["APERTURA", "Apertura (✕)"]].forEach(([v, t]) => { const o = el("option", "", t, selKind); o.value = v; });
    selKind.value = f.get("tipo") || "PUNTO";

    const fProt = mkField("Protección / Apertura");
    selProt = el("select", "", null, fProt);
    PROTECTION_TYPES.forEach(p => { const o = el("option", "", p.label, selProt); o.value = p.id; });
    selProt.value = String(f.get("proteccionTipo") || "");

    const fEpt = mkField("Puesta a Tierra (EPT)");
    const selEpt = el("select", "", null, fEpt);
    EPT_TYPES.forEach(t => { const o = el("option", "", t || "— Ninguna —", selEpt); o.value = t; });
    selEpt.value = String(f.get("eptTipo") || "");

    const fAcc = mkField("Acción a ejecutar", true);
    const inpAccion = el("input", "", null, fAcc);
    inpAccion.placeholder = "Ej. Abrir DBC, instalar EPT BT y MT...";
    inpAccion.value = String(f.get("accionPT") || "");

    // Tab 2: Observaciones con fecha y hora automática
    const obsList = el("div", "obs-list", null, paneObs);
    obsList.style.minHeight = "180px";
    obsList.style.maxHeight = "260px";
    const renderObs = () => {
      obsList.replaceChildren();
      tObs.textContent = `Observaciones (${localObs.length})`;
      if (!localObs.length) {
        el("div", "", "Sin observaciones registradas.", obsList).style.cssText = "font-size:12px;color:#94A3B8;padding:12px;text-align:center;";
        return;
      }
      for (const o of [...localObs].reverse()) {
        const it = el("div", "obs-item", null, obsList);
        el("div", "obs-date", (o.at || "") + (o.auto ? " · automática" : ""), it);
        el("div", "", o.text || "", it);
      }
    };
    renderObs();

    const addObsRow = el("div", "inline-input-row", null, paneObs);
    const inpObs = el("input", "", null, addObsRow);
    inpObs.placeholder = "Escribir observación y presionar Enter...";
    const bAddObs = el("button", "btn-outline", "+ Agregar", addObsRow);
    const pushObs = () => {
      const txt = inpObs.value.trim();
      if (!txt) return;
      const stamp = HIST.formatDate(new Date().toISOString());
      localObs.push({ text: txt, at: stamp });
      inpObs.value = "";
      renderObs();
    };
    bAddObs.onclick = pushObs;
    inpObs.onkeydown = (ev) => { if (ev.key === "Enter") { ev.preventDefault(); pushObs(); } };

    const footer = el("div", "", null, body);
    footer.style.cssText = "display:flex;justify-content:flex-end;gap:8px;margin-top:4px;";
    const bCancel = el("button", "btn-outline", "Cancelar", footer);
    bCancel.onclick = closeModal;
    const bSave = el("button", "btn-primary", "Guardar cambios", footer);
    bSave.onclick = () => {
      pushObs();
      pushUndoSnapshot(`Editar ${getPointCode(f)}`);
      const hist = beginHistory([f], EDIT_FIELDS);
      const prevProt = String(f.get("proteccionTipo") || "");
      const prevSsee = String(f.get("sseeCode") || "");
      if (Number(inpNum.value) > 0) f.set("numero", Number(inpNum.value));
      f.set("rolPT", inpRol.value.trim());
      f.set("codigo", inpCode.value.trim() || "Sin código");
      const sseeClean = inpSsee.value.trim().toUpperCase();
      f.set("sseeCode", sseeClean ? `SSEE ${sseeClean}` : "");
      f.set("codigoTerreno", inpTer.value.trim().toUpperCase());
      f.set("estadoEjec", selSt.value);
      f.set("tipo", selKind.value);
      const chosenProt = selProt.value || (sseeClean ? "DF_XS" : "");
      f.set("proteccionTipo", chosenProt);
      f.set("eptTipo", selEpt.value);
      f.set("tipoEquipo", selEpt.value || (PROTECTION_TYPES.find(p => p.id === chosenProt)?.short || ""));
      f.set("accionPT", inpAccion.value.trim());
      f.set("observaciones", localObs);
      hist.commit({ origin: "user", action: "Edición de punto" });
      styleCache = new WeakMap();
      markDirty();
      refreshAll();
      closeModal();
      if (chosenProt && chosenProt !== prevProt) {
        const gmCur = f.get("gnatMeta");
        if (gmCur && gmCur.lockedDeviceId) { gmCur.lockedDeviceId = 0; f.set("gnatMeta", gmCur); }
      }
      if ((chosenProt && chosenProt !== prevProt) || (sseeClean && `SSEE ${sseeClean}` !== prevSsee)) {
        enqueueGnatMetadataSync([f], true);
      }
    };
  }

  // R25·S7 — un solo bloque colapsable «Catálogo GNAT» reúne lo que antes eran la franja «GNAT · n/m» y las
  // píldoras Precargar / Mapear todos: dos tareas de fondo (sincronizar los puntos con GNAT y precargar el
  // catálogo de postes), cada una con su progreso y sus botones rotulados. Colapsado por defecto: sólo el estado.
  // La conducta de precarga, pausa y cancelación es la misma de siempre (onPrefetchClick, cancelDrain).
  function renderCatalogBlock() {
    const q = state.syncQueue;
    const syncActive = q.running || q.paused;
    const hasCodes = state.points.some((f) => getPointCode(f));
    if (!hasCodes && !syncActive && !prefetch.running) {
      catalogBlock.classList.add("hidden");
      return;
    }
    catalogBlock.classList.remove("hidden");
    catalogBlock.replaceChildren();
    const total = networkCache.list.length;
    const counts = `${total} postes en caché${prefetch.saved ? ` (+${prefetch.saved} esta corrida)` : ""}`;
    const pfState = prefetch.running ? (prefetch.paused ? "Precarga en pausa" : "Precargando") : "";
    const status = syncActive
      ? `${q.paused ? "Sincronización en pausa" : "Sincronizando"} · ${q.done}/${q.total}`
      : prefetch.error ? `Error de precarga: ${prefetch.error}` : (pfState ? `${pfState} · ${counts}` : counts);

    const head = el("button", "catalog-head", null, catalogBlock);
    head.setAttribute("aria-expanded", catalogOpen ? "true" : "false");
    head.title = "Catálogo GNAT: precarga de postes y sincronización con GNAT";
    el("span", "catalog-title", "Catálogo GNAT", head);
    el("span", "catalog-status", status, head);
    el("span", "catalog-chev", catalogOpen ? "▴" : "▾", head);
    if (syncActive || prefetch.running) {
      const bar = el("div", "catalog-bar" + (syncActive ? "" : " indet"), null, catalogBlock);
      const fill = el("div", "catalog-bar-fill", null, bar);
      if (syncActive) fill.style.width = `${q.total ? Math.round((q.done / q.total) * 100) : 0}%`;
    }
    head.onclick = () => { catalogOpen = !catalogOpen; renderCatalogBlock(); };
    if (!catalogOpen) return;

    const body = el("div", "catalog-body", null, catalogBlock);
    const btn = (text, hint, onClick, parent, disabled = false) => {
      const b = el("button", "catalog-btn", text, parent);
      labelBtn(b, hint);
      b.disabled = disabled;
      b.onclick = onClick;
      return b;
    };
    el("div", "catalog-stats", counts, body);
    if (prefetchProgressText()) el("div", "catalog-stats", prefetchProgressText(), body);
    if (prefetch.error) el("div", "catalog-stats catalog-err", prefetch.error, body);
    const acts = el("div", "catalog-actions", null, body);
    if (!prefetch.running) {
      btn("Precargar", "Precarga en segundo plano los postes del vecindario del proyecto; cede ante tus consultas", () => onPrefetchClick(false), acts, !hasCodes);
      btn("Mapear todos", `Busca los postes con código F0-F9 y FA-FZ (sin conexiones ni aperturas). Reanudable. Prefijos cerrados: ${prefetch.closed ?? "?"}${prefetch.stats?.phase ? ` · ${prefetchProgressText()}` : ""}`, () => {
        if (w.confirm("Busca todos los postes de GNAT (solo código y coordenada) en segundo plano, de a una consulta y cediendo ante lo que hagas. No reconstruye conexiones, tramos ni aperturas: eso es aparte. Puede tardar horas. Lo avanzado se guarda: si lo pausás o cerrás el navegador, al volver a pulsar continúa donde quedó. ¿Empezar?")) onPrefetchClick(true);
      }, acts, !hasCodes);
    } else {
      btn(prefetch.paused ? "Reanudar" : "Pausar", prefetch.paused ? "Reanudar la precarga del catálogo" : "Pausar la precarga del catálogo", () => onPrefetchClick(false), acts);
      btn("Cancelar", "Cancelar la precarga del catálogo (lo avanzado queda guardado)", () => { getPrefetchCore().stop(); renderCatalogBlock(); }, acts);
    }
    if (syncActive) {
      el("div", "catalog-stats", `Sincronización de puntos con GNAT: ${q.done}/${q.total}`, body);
      const sacts = el("div", "catalog-actions", null, body);
      btn(q.paused ? "Reanudar" : "Pausar", q.paused ? "Reanudar sincronización" : "Pausar sincronización", () => {
        q.paused = !q.paused;
        renderCatalogBlock();
        if (canStartDrain(q)) drainGnatSyncQueue();
      }, sacts);
      btn("Cancelar", "Cancelar sincronización", () => {
        cancelDrain(q);
        renderCatalogBlock();
        renderTable();
      }, sacts);
    }
  }

  // S15: el código de poste y el código de S/E son dos nombres igual de válidos del
  // mismo punto, así que la coordenada ingresada se valida contra los dos y gana el
  // que coincide. El que no coincide se descarta sin reportarlo: no es un error del
  // dato. Sólo cuando no coincide con ninguno de los dos, la coordenada es el problema.
  // Puro a propósito —recibe el medidor de distancia— porque la decisión no depende
  // del mapa ni de la red, y así se puede probar sola.
  function pickCoordCandidate(candidates, enteredLL, meters) {
    if (!enteredLL || !Array.isArray(candidates) || !candidates.length) return null;
    return candidates
      .map(c => ({ label: c.label, hit: c.hit, meters: meters(enteredLL, c.hit.lonlat) }))
      .sort((a, b) => a.meters - b.meters)[0];
  }

  // El historial de una sincronización: lo que GNAT cambió en el punto (un lote por corrida del drain).
  async function syncSinglePointWithGnat(f, force = false, batchId = "") {
    if (!f) return false;
    const hist = beginHistory([f], SYNC_FIELDS);
    try {
      return await reconcilePointWithGnat(f, force);
    } finally {
      hist.commit({ origin: "gnat", action: "Sincronización con GNAT", batchId });
    }
  }

  async function reconcilePointWithGnat(f, force) {
    if (!force && f.get("syncStatus") === "cancelled") return false;
    const prevStatus = f.get("syncStatus");
    f.set("syncStatus", "loading");

    const proj = map.getView().getProjection();
    const code = getPointCode(f).toUpperCase();
    const sseeRaw = String(f.get("sseeCode") || "").replace(/^SSEE\s+/i, "").trim().toUpperCase();
    const hasExistingGeom = Boolean(f.getGeometry());
    const existingLL = hasExistingGeom ? ol.proj.toLonLat(f.getGeometry().getCoordinates(), proj) : null;
    const notes = [];
    let snappedToGnat = false;
    const fieldDisc = []; // S3: el valor del usuario se queda y GNAT difiere

    try {
      const isApPoint = (f.get("tipo") || "PUNTO") === "APERTURA";
      const userProtPref = String(f.get("proteccionTipo") || "");
      // 1. Búsqueda DIRECTA por código (si es APERTURA prioriza tipo declarado o el equipo más cercano al clic)
      const lockedDevId = Number(f.get("gnatMeta")?.lockedDeviceId || 0);
      const hitPole = (code && code !== "SIN CÓDIGO")
        ? await resolveCodeInGnat(code, true, isApPoint, { preferredProt: userProtPref, nearLonLat: existingLL, returnAllDevices: isApPoint, lockedDeviceId: lockedDevId })
        : null;
      if (isApPoint && hitPole?.protId) {
        const disc = reconcileField(f, "proteccionTipo", hitPole.protId, "gnat");
        if (disc) fieldDisc.push(disc);
      }
      if (f.get("syncStatus") === "cancelled") return false;
      const hitSsee = (sseeRaw && sseeRaw !== code) ? await resolveCodeInGnat(sseeRaw, true, false, { preferSsee: true, nearLonLat: existingLL || hitPole?.lonlat || null }) : null;
      if (f.get("syncStatus") === "cancelled") return false;

      const primaryHit = hitPole || hitSsee;
      // Los dos nombres del punto, medidos contra la coordenada ingresada: gana el más
      // cercano. Sin coordenada ingresada no hay nada que validar y ahí se conserva la
      // regla S14: una S/E resuelta sola no mueve el pin ni se usa para medir distancia.
      const locCandidates = [
        hitPole?.lonlat ? { label: "poste", hit: hitPole } : null,
        hitSsee?.lonlat ? { label: "S/E", hit: hitSsee } : null
      ].filter(Boolean);
      const locMatch = pickCoordCandidate(locCandidates, existingLL, haversineMeters);
      const locHit = locMatch ? locMatch.hit : (hitPole || (isApPoint ? primaryHit : null));

      if (!primaryHit?.lonlat) {
        // Fallback: si no apareció por código pero tiene coordenada Excel, mirar qué hay en esa coordenada
        if (existingLL) {
          const nb = await inspectPoleNeighborhoodInGnat(code, existingLL, [], true);
          const nearPole = (nb.detectedPoleCode || "").toUpperCase();
          const nearSsee = (nb.sseeList[0] || "").toUpperCase();
          const nearDev = nb.devices[0] || null;
          notes.push(nearPole
            ? `Código ${code} no encontrado en GNAT (en esta coord. figura ${nearPole}) — verificar.`
            : `Código ${code || sseeRaw} no encontrado en GNAT.`);
          if (nearSsee) {
            const disc = reconcileField(f, "sseeCode", `SSEE ${nearSsee}`, "gnat");
            if (disc) fieldDisc.push(disc);
            reconcileField(f, "proteccionTipo", "DF_XS", "app");
          }
          f.set("gnatMeta", {
            poleCode: nearPole,
            sseeCode: nearSsee ? `SSEE ${nearSsee}` : "",
            coci3f: nb.coci3f,
            deviceDisplay: nearDev ? `${nearDev.type}${nearDev.realState ? " · " + nearDev.realState : ""}` : "",
            fieldDiscrepancies: fieldDisc,
            syncedAt: new Date().toLocaleTimeString("es-CL", { hour: "2-digit", minute: "2-digit" })
          });
          f.set("syncNote", notes.join(" "));
          f.set("syncStatus", "mismatch");
        } else {
          f.set("syncNote", `Código ${code || sseeRaw} no encontrado en GNAT.`);
          f.set("syncStatus", "not_found");
        }
        return false;
      }

      let bothDistPending = null;
      if (hitPole?.lonlat && hitSsee?.lonlat) {
        const dBoth = haversineMeters(hitPole.lonlat, hitSsee.lonlat);
        if (dBoth > 40) bothDistPending = dBoth;
      }
      // Avisos que NO son una inconsistencia del punto: se muestran, pero no lo marcan en rojo.
      const infoNotes = [];

      // La coordenada ingresada se mide contra los dos nombres del punto (poste y S/E) y decide
      // reconcile-core (S2): a <= 1 m manda GNAT; a más NO se mueve nada, queda una discrepancia con la
      // distancia (gnatMeta.discrepancy) y el punto en «mismatch»; una coordenada confirmada no se toca.
      // El aviso da las dos distancias para poder descartar el nombre equivocado de un vistazo.
      let distMeters = 0;
      let coordDiscrepancy = null;
      if (locMatch) {
        distMeters = locMatch.meters;
        const dec = applyGnatCoordinate(f, locHit.lonlat);
        if (dec.action === "adopt-gnat") {
          snappedToGnat = true;
        } else if (dec.discrepancy) {
          const measured = locCandidates
            .map(c => `${c.label} ${c.hit.code} a ${Math.round(haversineMeters(existingLL, c.hit.lonlat))} m`)
            .join(" y ");
          notes.push(`Tu coord. Excel no coincide con GNAT: ${measured} — verificar la coordenada.`);
          coordDiscrepancy = { ...dec.discrepancy, gnatLonLat: locHit.lonlat };
        }
      } else if (locHit) {
        if (applyGnatCoordinate(f, locHit.lonlat).action === "adopt-gnat") snappedToGnat = true;
      } else {
        // Sólo se resolvió la S/E y no hay coordenada con la cual ubicar el punto.
        infoNotes.push(`Se ubicó la S/E ${primaryHit.code}; sin coordenada no hay dónde ubicar el punto.`);
      }

      // 2. Rescatar metadata técnica (S/E, COCI_3F kA, protecciones reales) en la coordenada exacta del poste en GNAT
      const probeLL = (snappedToGnat || !existingLL || coordDiscrepancy) ? (locHit?.lonlat || existingLL || primaryHit.lonlat) : existingLL;
      const nb = await inspectPoleNeighborhoodInGnat(primaryHit.code, probeLL, [], true);
      if (f.get("syncStatus") === "cancelled") return snappedToGnat;

      const sseeConfirmedHere = sseeRaw && nb.sseeList.some(x => x.toUpperCase() === sseeRaw);
      if (bothDistPending !== null && !sseeConfirmedHere) {
        // No es un error del punto: la S/E resuelta puede ser otro objeto con el mismo
        // código. Con DIST. EXCEL↔GNAT en 0 m marcarlo en rojo contradecía el dato (S11).
        infoNotes.push(`La S/E ${sseeRaw} resuelta está a ${Math.round(bothDistPending)} m del poste ${code}: puede ser otro objeto con el mismo código.`);
      }
      const foundSsee = (nb.sseeList[0] || sseeRaw || "").toUpperCase();
      const foundDev = nb.devices[0] || primaryHit.devices?.[0] || null;
      if (foundSsee) {
        const disc = reconcileField(f, "sseeCode", `SSEE ${foundSsee}`, "gnat");
        if (disc) fieldDisc.push(disc);
      }

      // Reconciliación automática S/E <-> Poste: si el usuario cargó el código de la S/E como código principal,
      // moverlo a Cód. S/E y promover el código real del poste (ej. F12810 -> Poste F731295 + SSEE F12810 + DF XS)
      const realPole = (nb.detectedPoleCode || "").toUpperCase();
      if (foundSsee && code === foundSsee) {
        // El código cargado es el de la S/E, no el de un poste: va al campo de S/E.
        const disc = reconcileField(f, "sseeCode", `SSEE ${foundSsee}`, "gnat");
        if (disc) fieldDisc.push(disc);
        if (realPole && realPole !== code) {
          f.set("codigo", realPole);
          reconcileField(f, "proteccionTipo", "DF_XS", "app");
        } else {
          // Sin un poste distinto no se repite el código de la S/E en los dos campos (S7).
          f.set("codigo", "Sin código");
          notes.push(`El código ${code} corresponde a la S/E, no a un poste: falta el código del poste — verificar.`);
        }
      }

      const hitProt = primaryHit.protId || (primaryHit.isOpeningDevice ? mapProtectionFromText(primaryHit.display || "") : "");
      const detectedProt = hitProt
        || (foundDev ? mapProtectionFromText(`${foundDev.type || ""} ${foundDev.display || ""}`) : "")
        || (foundSsee ? "DF_XS" : "");

      const userProt = String(f.get("proteccionTipo") || "");
      if (detectedProt) {
        const disc = reconcileField(f, "proteccionTipo", detectedProt, (hitProt || foundDev) ? "gnat" : "app");
        if (disc) fieldDisc.push(disc);
        if (!userProt && ["RC", "DBC", "DC", "DDFF", "SECC", "INT_MT"].includes(detectedProt) && !foundSsee) {
          f.set("tipo", "APERTURA");
        }
      } else if (userProt && !detectedProt && !primaryHit.isOpeningDevice && userProt !== "DF_XS" && !userProt.endsWith("_BT")) {
        notes.push(`Declaraste ${PROTECTION_TYPES.find(p => p.id === userProt)?.short || userProt}, pero GNAT no reporta equipo de apertura aquí — verificar.`);
      }

      f.set("gnatMeta", {
        poleCode: (primaryHit.isSsee && !nb.detectedPoleCode) ? "" : (nb.detectedPoleCode || primaryHit.code),
        display: primaryHit.display || primaryHit.code,
        sseeCode: foundSsee ? `SSEE ${foundSsee}` : "",
        coci3f: nb.coci3f,
        deviceDisplay: foundDev ? `${foundDev.type || foundDev.display}${foundDev.realState ? " · " + foundDev.realState : ""}` : (foundSsee ? "Desconectador Fusible XS (S/E)" : ""),
        gnatLonLat: primaryHit.lonlat,
        lockedDeviceId: lockedDevId || primaryHit.surrogateId || 0,
        availableDevices: Array.isArray(primaryHit.allDevices) ? primaryHit.allDevices.map(d => ({
          display: d.display,
          protId: d.protId || mapProtectionFromText(d.display || ""),
          lonlat: d.lonlat,
          surrogateId: d.surrogateId || d.objectId || 0
        })) : [],
        distMeters: snappedToGnat ? 0 : distMeters,
        discrepancy: coordDiscrepancy,
        fieldDiscrepancies: fieldDisc,
        syncedAt: new Date().toLocaleTimeString("es-CL", { hour: "2-digit", minute: "2-digit" })
      });
      f.set("syncNote", [...notes, ...infoNotes].join(" "));
      f.set("syncStatus", notes.length ? "mismatch" : "ok");
      return snappedToGnat;
    } catch (err) {
      console.warn("syncSinglePointWithGnat error:", err);
      if (f.get("syncStatus") === "loading") {
        f.set("syncNote", `Error al consultar GNAT: ${err?.message || "timeout"}`);
        f.set("syncStatus", prevStatus === "ok" ? "ok" : "not_found");
      }
      return snappedToGnat;
    }
  }

  function canStartDrain(q) {
    return Boolean(q) && !q.running && !q.paused;
  }

  function claimDrain(q) {
    if (!canStartDrain(q)) return false;
    q.running = true;
    q.cancelled = false;
    return true;
  }

  function cancelDrain(q) {
    // Pide parar y limpia la cola, pero NO suelta `running`: lo suelta la corrida que
    // lo tomó, al terminar (R6.3). Si lo soltara acá, reencolar mientras la corrida
    // anterior sigue esperando su await abriría un segundo drain.
    q.cancelled = true;
    q.paused = false;
    for (const f of q.items) {
      if (f.get("syncStatus") === "loading") f.set("syncStatus", "cancelled");
    }
    q.items = [];
  }

  function releaseDrain(q) {
    q.running = false;
    return !q.paused && q.items.length > 0;
  }

  async function drainGnatSyncQueue() {
    const q = state.syncQueue;
    if (!claimDrain(q)) return;
    renderCatalogBlock();

    const touchedZones = new Set();
    const batchId = HIST.batchId({ kind: "sync" }); // un lote por corrida del drain
    while (q.items.length > 0 && !q.paused && !q.cancelled) {
      const f = q.items.shift();
      if (!f || f.get("syncStatus") === "cancelled") {
        q.done++;
        renderCatalogBlock();
        continue;
      }
      try {
        const moved = await syncSinglePointWithGnat(f, false, batchId);
        if (moved) {
          getPointZoneIds(f).forEach(z => touchedZones.add(z));
          ensureVectorLayer();
        }
      } catch (err) {
        console.warn("GNAT sync item error:", err);
      }
      q.done++;
      try {
        renderCatalogBlock();
        renderTable();
        rebuildOverlayLayers();
      } catch (err) {
        console.warn("UI render error during sync:", err);
      }
    }

    // Reajustar automáticamente los polígonos de las zonas cuyos puntos se movieron a su poste exacto en GNAT
    for (const zid of touchedZones) {
      const z = state.zones.get(zid);
      if (z && Array.isArray(z.customRing) && z.customRing.length >= 3) {
        generateZonePolygonFromPoints(zid);
      }
    }

    if (releaseDrain(q)) {
      // Quedan items encolados (p. ej. reencolados tras cancelar): el único owner
      // arranca la corrida siguiente, sin depender de quién encoló.
      drainGnatSyncQueue();
    } else if (q.items.length === 0) {
      q.paused = false;
      rebuildOverlayLayers();
      markDirty();
    }
    renderCatalogBlock();
  }

  function enqueueGnatMetadataSync(feats, force = false) {
    const list = (feats || []).filter(Boolean);
    if (!list.length) return;
    const q = state.syncQueue;
    for (const f of list) {
      if (force) f.set("syncStatus", "loading");
      else if (f.get("syncStatus") !== "cancelled") f.set("syncStatus", "loading");
      if (!q.items.includes(f)) {
        q.items.push(f);
        q.total++;
      }
    }
    if (canStartDrain(q)) {
      q.done = 0;
      q.total = q.items.length;
      drainGnatSyncQueue();
    } else {
      renderCatalogBlock();
      renderTable();
    }
  }

  function pasteRowRejection(lonlat) {
    const hasCoords = Array.isArray(lonlat) && lonlat.length === 2 && Number.isFinite(lonlat[0]) && Number.isFinite(lonlat[1]);
    return hasCoords ? null : "sin coordenadas";
  }

  function openPasteCodesModal() {
    openModalLayer();
    const card = el("div", "modal-card", null, modalBackdrop);
    card.style.width = "min(640px, 95vw)";
    const head = el("div", "modal-head", null, card);
    el("h2", "", "Importar códigos o tabla desde Excel", head);
    const bClose = el("button", "btn-outline", "×", head);
    labelBtn(bClose, "Cerrar");
    bClose.onclick = closeModal;

    const body = el("div", "modal-body", null, card);
    el("div", "", "Pega una lista de códigos o copia/pega filas directo desde Excel (con o sin coordenadas):", body).style.fontSize = "12px";
    const ta = el("textarea", "", null, body);
    ta.style.cssText = "width:100%;height:110px;border:1px solid var(--border);border-radius:8px;padding:8px;font:12px monospace;";
    ta.placeholder = "N°\tCOD POSTE\tLatitud\tLongitud\n55\tFBP9122\t-37,9159\t-72,9496";

    const optRow = el("div", "inline-input-row", null, body);
    optRow.style.justifyContent = "space-between";
    const hdrLbl = el("label", "", null, optRow);
    hdrLbl.style.cssText = "display:flex;align-items:center;gap:6px;font-size:12px;cursor:pointer;";
    const chkHeader = el("input", "", null, hdrLbl);
    chkHeader.type = "checkbox";
    el("span", "", "Primera fila es encabezado", hdrLbl);

    const grpRow = el("div", "", null, body);
    grpRow.style.cssText = "display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:8px;background:#F8FAFC;border:1px solid var(--border);border-radius:8px;padding:8px;";

    const mkGrp = (lblTxt) => {
      const box = el("div", "", null, grpRow);
      box.style.cssText = "display:flex;flex-direction:column;gap:3px;";
      el("span", "", lblTxt, box).style.cssText = "font-size:10px;font-weight:700;color:#475569;text-transform:uppercase;";
      const sel = el("select", "", null, box);
      sel.style.cssText = "padding:4px 6px;border:1px solid var(--border);border-radius:6px;font-size:12px;background:#fff;";
      return sel;
    };

    const selTargetZone = mkGrp("Zona del lote");
    const optNoZ = el("option", "", "— Sin zona —", selTargetZone); optNoZ.value = "";
    for (const z of state.zones.values()) {
      const o = el("option", "", `${z.id} · ${z.name}`, selTargetZone); o.value = z.id;
    }
    const optNewZ = el("option", "", "+ Crear zona nueva...", selTargetZone); optNewZ.value = "__NEW__";
    selTargetZone.value = "T";

    const selTargetSup = mkGrp("Supervisor (opc.)");
    for (const s of state.supervisors.values()) {
      const o = el("option", "", s.id === "default" ? "— Sin asignar —" : `${s.initials} · ${s.name}`, selTargetSup);
      o.value = s.id;
    }

    const selTargetSt = mkGrp("Estado inicial");
    for (const st of state.statuses.values()) {
      const o = el("option", "", st.name, selTargetSt); o.value = st.id;
    }
    selTargetSt.value = "pendiente";

    const newZoneRow = el("div", "inline-input-row hidden", null, body);
    const inpNewZoneName = el("input", "", null, newZoneRow);
    inpNewZoneName.placeholder = "Nombre o ID de la nueva zona (ej. V2, Tramo Norte)...";
    const inpNewZoneCol = el("input", "", null, newZoneRow);
    inpNewZoneCol.type = "color";
    inpNewZoneCol.value = "#00C853";
    inpNewZoneCol.style.cssText = "width:36px;height:30px;padding:1px;border:1px solid var(--border);border-radius:6px;";
    selTargetZone.addEventListener("change", () => {
      newZoneRow.classList.toggle("hidden", selTargetZone.value !== "__NEW__");
    });

    const previewTitle = el("div", "", "Vista previa de columnas (puedes cambiar cualquier etiqueta):", body);
    previewTitle.style.cssText = "font-size:11px;font-weight:700;color:#475569;display:none;";
    const previewWrap = el("div", "preview-wrap hidden", null, body);

    let parsedState = { rows: [], hasHeader: false, colRoles: [] };
    let headerTouchedByUser = false;

    const ROLE_OPTIONS = [
      ["codigo", "Código Poste (GNAT)"],
      ["sseeCode", "Cód. S/E"],
      ["numero", "N°"],
      ["lat", "Latitud"],
      ["lon", "Longitud"],
      ["codigoTerreno", "Cód. terreno"],
      ["supervisor", "Supervisor"],
      ["obs", "Observación"],
      ["estado", "Estado"],
      ["ignorar", "Ignorar"]
    ];

    const renderPreview = () => {
      const parsed = parseSmartTableText(ta.value);
      if (!parsed.rows.length) {
        previewTitle.style.display = "none";
        previewWrap.classList.add("hidden");
        parsedState = parsed;
        return;
      }
      if (!headerTouchedByUser) chkHeader.checked = parsed.hasHeader;
      parsed.hasHeader = chkHeader.checked;
      parsedState = parsed;

      previewTitle.style.display = "";
      previewWrap.classList.remove("hidden");
      previewWrap.replaceChildren();

      const tbl = el("table", "preview-table", null, previewWrap);
      const th = el("thead", "", null, tbl);
      const trh = el("tr", "", null, th);
      parsed.colRoles.forEach((role, ci) => {
        const cell = el("th", "", null, trh);
        const sel = el("select", "", null, cell);
        for (const [val, txt] of ROLE_OPTIONS) {
          const o = el("option", "", txt, sel);
          o.value = val;
        }
        sel.value = role;
        sel.onchange = () => { parsedState.colRoles[ci] = sel.value; };
      });
      const tb = el("tbody", "", null, tbl);
      const sampleRows = (parsed.hasHeader ? parsed.rows.slice(1) : parsed.rows).slice(0, 4);
      for (const r of sampleRows) {
        const tr = el("tr", "", null, tb);
        for (const val of r) el("td", "", val, tr);
      }
    };

    ta.addEventListener("input", () => { headerTouchedByUser = false; renderPreview(); });
    chkHeader.addEventListener("change", () => { headerTouchedByUser = true; renderPreview(); });

    const footer = el("div", "", null, body);
    footer.style.cssText = "display:flex;justify-content:flex-end;gap:8px;";
    const bCancel = el("button", "btn-outline", "Cancelar", footer);
    bCancel.onclick = closeModal;
    const bRun = el("button", "btn-primary", "⚡ Agregar a tabla y ubicar", footer);
    bRun.onclick = () => {
      if (!parsedState.rows.length) return;
      const dataRows = parsedState.hasHeader ? parsedState.rows.slice(1) : parsedState.rows;
      const roles = parsedState.colRoles;
      let targetZ = selTargetZone.value;
      if (targetZ === "__NEW__") {
        targetZ = createZone(inpNewZoneName.value.trim() || "Nueva", inpNewZoneCol.value);
      }
      const targetSup = selTargetSup.value || "default";
      if (targetSup !== "default") state.multiSupervisorEnabled = true;
      const defaultSt = selTargetSt.value || "pendiente";
      const toResolveBg = [];
      const placedIndices = [];
      let rejectedNoCoords = 0;

      for (const row of dataRows) {
        let numero = null, codigo = "", sseeCode = "", codigoTerreno = "", lat = null, lon = null, obsText = "", stName = "", supName = "";
        row.forEach((cell, ci) => {
          const role = roles[ci];
          const val = String(cell || "").trim();
          if (!val || role === "ignorar") return;
          if (role === "numero") {
            const n = Number(val.replace(/[^\d]/g, ""));
            if (n > 0) numero = n;
          } else if (role === "codigo") {
            const pm = /^([^()]+?)\s*\(([^()]+)\)\s*$/.exec(val);
            if (pm) {
              codigo = pm[1].trim();
              if (!codigoTerreno) codigoTerreno = pm[2].trim();
            } else {
              codigo = val;
            }
          } else if (role === "sseeCode") {
            sseeCode = val.replace(/^SSEE\s+/i, "").trim().toUpperCase();
          } else if (role === "codigoTerreno") {
            codigoTerreno = val;
          } else if (role === "lat") {
            const n = Number(val.replace(",", "."));
            if (Number.isFinite(n)) lat = n;
          } else if (role === "lon") {
            const n = Number(val.replace(",", "."));
            if (Number.isFinite(n)) lon = n;
          } else if (role === "obs") {
            obsText = obsText ? `${obsText} · ${val}` : val;
          } else if (role === "estado") {
            stName = val;
          } else if (role === "supervisor") {
            supName = val;
          }
        });

        if (!codigo && !sseeCode && !codigoTerreno) continue;
        // Normalizar si lat/lon vinieran invertidos para Chile
        let lonlat = null;
        if (lat !== null && lon !== null) {
          if (Math.abs(lat) > 60 && Math.abs(lon) <= 60) lonlat = [lat, lon];
          else lonlat = [lon, lat];
        } else {
          lonlat = extractLatLonFromLine(row.join(" "));
        }

        if (pasteRowRejection(lonlat)) {
          rejectedNoCoords++;
          continue;
        }

        let estadoEjec = defaultSt;
        if (stName) {
          const matchSt = [...state.statuses.values()].find(s => CAT.foldText(s.name) === CAT.foldText(stName));
          if (matchSt) estadoEjec = matchSt.id;
        }
        const obsArr = obsText ? [{ text: obsText, at: HIST.formatDate(new Date().toISOString()) }] : [];

        const feat = upsertPointOnMap({
          // El código de la S/E no se usa como código de poste: repetirlo en los dos
          // campos es lo que rompía la sincronización (S7). Sin poste, el punto queda
          // sin código de poste pero conserva su S/E.
          codigo: codigo || codigoTerreno,
          codigoTerreno,
          sseeCode: sseeCode ? `SSEE ${sseeCode}` : "",
          proteccionTipo: sseeCode ? "DF_XS" : "",
          numero,
          lonlat,
          tipo: "PUNTO",
          bloqueId: targetZ,
          bloques: targetZ ? [targetZ] : [],
          estadoEjec,
          observaciones: obsArr,
          syncStatus: "loading"
        });
        // El supervisor de la fila gana sobre el desplegable global. Se compara sin
        // tildes ni mayusculas, y se acepta el nombre recortado ("Tomas Lem" vs
        // "Tomas Lemunao"), que es como lo escribe la planilla a mano.
        let rowSup = targetSup;
        if (supName) {
          const folded = CAT.foldText(supName);
          const hit = [...state.supervisors.values()].find((s) => {
            const n = CAT.foldText(s.name);
            const ini = CAT.foldText(s.initials);
            if (folded === n || folded === ini) return true;
            return folded.length >= 4 && (n.startsWith(folded) || folded.startsWith(n));
          });
          if (hit) rowSup = hit.id;
          else if (LEGACY_COLOR_TO_SUP[supName]) rowSup = LEGACY_COLOR_TO_SUP[supName];
        }
        if (rowSup !== "default") {
          feat.set("supervisorId", rowSup);
          state.multiSupervisorEnabled = true;
        }
        const idx = state.points.indexOf(feat);
        if (lonlat && idx >= 0) placedIndices.push(idx);
        toResolveBg.push(feat);
      }

      closeModal();
      ensureVectorLayer();
      markDirty();
      refreshAll();
      if (placedIndices.length) fitPoints(placedIndices);
      if (toResolveBg.length) enqueueGnatMetadataSync(toResolveBg, true);
      if (toResolveBg.length || rejectedNoCoords) {
        const parts = [];
        if (toResolveBg.length) parts.push(`${toResolveBg.length} fila(s) cargadas · sincronizando metadata GNAT en segundo plano...`);
        if (rejectedNoCoords) parts.push(`${rejectedNoCoords} fila(s) sin coordenadas no se agregaron.`);
        showToast(parts.join(" "), rejectedNoCoords > 0);
      }
    };
  }

  function openSupervisorsModal() {
    openModalLayer();
    const card = el("div", "modal-card", null, modalBackdrop);
    const head = el("div", "modal-head", null, card);
    el("h2", "", "Equipo y modo multi-supervisor", head);
    const bClose = el("button", "btn-outline", "Listo", head);
    bClose.onclick = () => { closeModal(); refreshAll(); };

    const body = el("div", "modal-body", null, card);
    const chkRow = el("label", "", null, body);
    chkRow.style.cssText = "display:flex;align-items:center;gap:8px;font-weight:600;cursor:pointer;background:var(--bg-muted);padding:10px;border-radius:8px;";
    const chk = el("input", "", null, chkRow);
    chk.type = "checkbox";
    chk.checked = state.multiSupervisorEnabled;
    el("span", "", "Mostrar columna y filtros por supervisor", chkRow);
    chk.onchange = () => { state.multiSupervisorEnabled = chk.checked; markDirty(); refreshAll(); };

    for (const s of state.supervisors.values()) {
      if (s.id === "default") continue;
      const row = el("div", "inline-input-row", null, body);
      row.style.cssText = "display:flex;align-items:center;gap:8px;border:1px solid var(--border);padding:6px 8px;border-radius:8px;";
      const sw = el("button", "swatch", "", row);
      labelBtn(sw, `Cambiar color de "${s.name}"`);
      sw.style.background = s.color;
      sw.onclick = () => openColorPickerPopover(sw, s.color, (c) => {
        s.color = c;
        sw.style.background = c;
        styleCache = new WeakMap();
        markDirty();
        refreshAll();
      });
      const inpInit = el("input", "", null, row);
      inpInit.value = s.initials;
      inpInit.style.maxWidth = "52px";
      inpInit.onchange = () => { s.initials = inpInit.value.trim().slice(0, 4) || s.id; markDirty(); refreshAll(); };
      const inpName = el("input", "", null, row);
      inpName.value = s.name;
      inpName.onchange = () => { s.name = inpName.value.trim() || s.initials; markDirty(); refreshAll(); };
    }
  }


  // =========================================================================
  // 17. DETALLE MT/BT (WMTS) Y EVENTOS DE TECLADO
  // =========================================================================
  const MTBT_LAYERS = new Set(["webmap.distribution.medium_voltage", "webmap.distribution.low_voltage", "webmap.infrastructure"]);
  const mtbtSources = new Set();
  const mtbtLayers = new Set();
  const originalGrids = new Map();
  (function scanLayers(col) {
    for (const layer of col?.getArray?.() || []) {
      const name = layer.get?.("title") || layer.get?.("name");
      if (MTBT_LAYERS.has(name)) {
        mtbtLayers.add(layer);
        const src = layer.getSource?.();
        const grid = src?.getTileGrid?.();
        if (grid && typeof grid.getZForResolution === "function") {
          if (!originalGrids.has(grid)) originalGrids.set(grid, grid.getZForResolution);
          mtbtSources.add(src);
        }
      }
      if (layer.getLayers) scanLayers(layer.getLayers());
    }
  })(map.getLayers());

  function setMtBtDetail(n) {
    state.mtbtDetail = Number(n) || 0;
    for (const [grid, orig] of originalGrids) {
      grid.getZForResolution = !state.mtbtDetail ? orig : function (res, dir) {
        const z = orig.call(this, res, dir);
        const max = Number.isFinite(this.getMaxZoom?.()) ? this.getMaxZoom() : z + 3;
        return Math.min(max, z + state.mtbtDetail);
      };
    }
    mtbtSources.forEach(s => s.changed?.());
    map.render?.();
  }

  function applyHighlightToLayerCanvas(ev) {
    if (!state.highlightNetwork) return;
    const ctx = ev?.context;
    if (!ctx) return;
    ctx.filter = "contrast(1.45) saturate(1.85) drop-shadow(0 0 0.7px rgba(0,0,0,0.45))";
  }
  function resetLayerCanvasFilter(ev) {
    if (ev?.context) ev.context.filter = "none";
  }
  for (const lyr of mtbtLayers) {
    lyr.on?.("prerender", applyHighlightToLayerCanvas);
    lyr.on?.("postrender", resetLayerCanvasFilter);
  }
  function setNetworkHighlight(on) {
    state.highlightNetwork = Boolean(on);
    mtbtSources.forEach(s => s.changed?.());
    map.render?.();
    showToast(state.highlightNetwork ? "Resaltado de red MT/BT activado." : "Resaltado de red MT/BT desactivado.");
  }

  // Búsqueda instantánea local + Enter para resolver el código en GNAT
  searchInput.oninput = () => {
    state.search = searchInput.value;
    if (!state.search.trim()) state.lastSearchMissing = [];
    refreshAll();
  };
  searchInput.addEventListener("search", () => {
    state.search = searchInput.value;
    if (!state.search.trim()) state.lastSearchMissing = [];
    refreshAll();
  });
  searchInput.onkeydown = async (ev) => {
    if (ev.key === "Enter" && searchInput.value.trim()) {
      const q = searchInput.value.trim();
      const vis = getFilteredPoints();
      if (vis.length > 0) {
        navigateTo(state.points.indexOf(vis[0]));
        return;
      }
      showToast(`Buscando "${q}" en GNAT...`);
      const hit = await resolveCodeInGnat(q, true, false, { returnAllDevices: true });
      const addResolvedHit = (chosen) => {
        const isOp = Boolean(chosen.isOpeningDevice);
        const feat = upsertPointOnMap({
          codigo: chosen.code,
          lonlat: chosen.lonlat,
          tipo: isOp ? "APERTURA" : "PUNTO",
          bloqueId: isOp ? "D" : "T",
          bloques: [isOp ? "D" : "T"],
          proteccionTipo: chosen.protId || "",
          origin: "gnat"
        });
        searchInput.value = "";
        state.search = "";
        ensureVectorLayer();
        markDirty();
        refreshAll();
        navigateTo(state.points.indexOf(feat));
        showToast(`Agregado desde GNAT: ${chosen.display || chosen.code}`);
      };
      if (hit?.allDevices && hit.allDevices.length > 1) {
        const r = searchInput.getBoundingClientRect();
        showPopoverAt(r.left, r.bottom + 6, (pop) => {
          el("div", "pop-title", `Varios equipos en ${hit.code} · Elige cuál agregar`, pop);
          for (const d of hit.allDevices) {
            const b = el("button", "pop-item", `✕ ${d.display}`, pop);
            b.onclick = () => { closePopover(); addResolvedHit(d); };
          }
        }, { anchor: searchInput });
      } else if (hit?.lonlat) {
        addResolvedHit(hit);
      } else {
        showToast(`No se encontró "${q}" en GNAT.`, true);
      }
    }
  };

  const stepFocus = (delta) => {
    const visible = getFilteredPoints();
    if (!visible.length) return;
    const curPos = visible.findIndex(f => state.points.indexOf(f) === state.focused);
    const nextPos = curPos < 0 ? 0 : (curPos + delta + visible.length) % visible.length;
    navigateTo(state.points.indexOf(visible[nextPos]));
  };
  btnPrev.onclick = () => stepFocus(-1);
  btnNext.onclick = () => stepFocus(1);

  tableWrap.addEventListener("keydown", (ev) => {
    if (ev.key === "ArrowDown") { ev.preventDefault(); stepFocus(1); }
    else if (ev.key === "ArrowUp") { ev.preventDefault(); stepFocus(-1); }
    else if (ev.key === "Enter" && state.focused >= 0) { ev.preventDefault(); openEditPointModal(state.focused); }
  });

  btnToggleDrawer.onclick = () => {
    state.drawerOpen = !state.drawerOpen;
    drawer.classList.toggle("hidden", !state.drawerOpen);
    btnToggleDrawer.classList.toggle("active-pill", state.drawerOpen);
    syncLayoutToMapViewport();
  };

  btnCollapse.onclick = () => {
    state.collapsed = true;
    topbar.style.display = "none";
    dock.style.display = "none";
    drawer.style.display = "none";
    fab.classList.remove("hidden");
  };

  fab.onclick = () => {
    state.collapsed = false;
    topbar.style.display = "";
    dock.style.display = "";
    drawer.style.display = "";
    fab.classList.add("hidden");
  };

  // S23: una sola guardia decide si el teclado pertenece a un campo de texto. Los atajos
  // de la extensión nunca deben escribir por el usuario en un buscador: por eso la regla
  // vive acá y no repetida en cada atajo.
  const isTypingTarget = (t) => {
    if (!t || t.nodeType !== 1) return false;
    const tag = String(t.tagName || "").toUpperCase();
    return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || t.isContentEditable === true;
  };
  // ÚNICO guardia de «el humano está escribiendo»: la interfaz vive en un Shadow DOM, donde target y
  // activeElement del documento se retargetean al anfitrión (un DIV), nunca a la caja de texto. Se mira el
  // elemento real: el origen del evento (composedPath) y el activo más profundo a través de los shadow roots.
  const deepActiveElement = (root) => {
    let el = root && root.activeElement;
    while (el && el.shadowRoot && el.shadowRoot.activeElement) el = el.shadowRoot.activeElement;
    return el || null;
  };
  const isTypingEvent = (ev) => {
    const path = typeof ev.composedPath === "function" ? ev.composedPath() : [];
    return isTypingTarget(path[0]) || isTypingTarget(ev.target) || isTypingTarget(deepActiveElement(doc));
  };

  // S23: una sola fuente para las dos familias de aspecto: el valor, el nombre que muestra
  // el toast y el atajo. Antes el id vivía en un array, el rótulo en el menú y el atajo en
  // otro lado — tres lugares que se desincronizan a la primera opción nueva.
  const LABEL_CONTENT_OPTIONS = [
    { id: "numero", label: "N°", hint: "Alt+Shift+1" },
    { id: "codigo", label: "Código de poste", hint: "Alt+Shift+2" },
    { id: "ssee", label: "Código SSEE", hint: "Alt+Shift+3" },
    { id: "numeroCodigo", label: "N° + Código", hint: "Alt+Shift+4" }
  ];

  const onKeyDown = (ev) => {
    const inInput = isTypingEvent(ev);
    if ((ev.ctrlKey || ev.metaKey) && ev.key.toLowerCase() === "z" && !inInput) {
      ev.preventDefault();
      performUndo();
      return;
    }
    if ((ev.altKey && !ev.ctrlKey && !ev.metaKey) && !inInput) {
      const n = Number(ev.key);
      if (Number.isInteger(n) && n >= 1 && n <= 4) {
        ev.preventDefault();
        if (ev.shiftKey) setLabelContent(LABEL_CONTENT_OPTIONS[n - 1].id);
        else setColorBy(COLOR_BY_OPTIONS[n - 1].id);
        return;
      }
    }
    if (!ev.ctrlKey && !ev.metaKey && !ev.altKey && ev.key.toLowerCase() === "h" && !inInput) {
      toggleHidePoles();
      return;
    }
    if (!ev.ctrlKey && !ev.metaKey && !ev.altKey && ev.key.toLowerCase() === "v" && !inInput) {
      toggleTableView();
      return;
    }
    if (!ev.ctrlKey && !ev.metaKey && !ev.altKey && ev.key.toLowerCase() === "l" && !inInput) {
      setLegendMode(LEGEND_CORE.nextLegendMode(state.legendMode));
      return;
    }
  };
  doc.addEventListener("keydown", onKeyDown);
  // Esc (R27): una sola regla. Si hay una capa abierta se cierra SOLO la superior y el evento se consume acá: la
  // selección y el modo del mapa no se tocan. Sin capas, Esc termina el modo del mapa y, si no hay modo, limpia la
  // selección. En captura, para que ningún otro manejador (el editor de una celda, la página de GNAT) lo reciba antes.
  const onEscapeKey = (ev) => {
    if (ev.key !== "Escape") return;
    if (layerTop()) {
      ev.preventDefault();
      ev.stopPropagation();
      closeTopLayer();
      return;
    }
    // Esc dentro de una caja de texto es de la caja: no toca la selección.
    if (isTypingEvent(ev)) return;
    // Deshace por capas, de la más fuerte a la más suave: modo del mapa → casillas → selección suave.
    if (state.cursorMode !== "nav") {
      finishPolygonDrawMode();
    } else if (state.selected.size > 0) {
      state.selected.clear();
      refreshAll();
    } else if (state.focused >= 0) {
      state.focused = -1;
      refreshAll();
    }
  };
  // Clic afuera (R27): un solo mousedown en captura sobre el documento. En captura ningún stopPropagation de un
  // elemento (fila, mira, celda) puede esconderlo, y composedPath() atraviesa el shadow root. Cierra la capa
  // superior si es transitoria y el clic no cayó en ella ni en su disparador (cuyo clic hace el toggle).
  const onOutsidePointerDown = (ev) => {
    const top = layerTop();
    if (!top || !top.transient || layerHasEventPath(top, ev.composedPath())) return;
    closeTopLayer();
  };
  doc.addEventListener("keydown", onEscapeKey, true);
  doc.addEventListener("mousedown", onOutsidePointerDown, true);

  function destroy() {
    w.clearTimeout(autosaveTimer);
    closeTableView();
    setCursorMode("nav");
    if (dragBoxInteraction) map.removeInteraction(dragBoxInteraction);
    map.un("singleclick", onMapSingleClick);
    viewportEl?.removeEventListener("contextmenu", onMapContextMenu);
    doc.removeEventListener("keydown", onKeyDown);
    doc.removeEventListener("keydown", onEscapeKey, true);
    doc.removeEventListener("mousedown", onOutsidePointerDown, true);
    closeAllLayers();
    if (vectorLayer) map.removeLayer(vectorLayer);
    if (hullLayer) map.removeLayer(hullLayer);
    if (spanLayer) map.removeLayer(spanLayer);
    if (routeLayer) map.removeLayer(routeLayer);
    if (linkLayer) map.removeLayer(linkLayer);
    setMtBtDetail(0);
    host.remove();
    if (w.__centralityV10?.destroy === destroy) delete w.__centralityV10;
  }

  btnClose.onclick = destroy;

  w.__centralityV10 = {
    destroy,
    toggle: () => state.collapsed ? fab.click() : btnCollapse.click(),
    openRecent: openStartModal
  };

  restoreBackupFolderHandle();
  setCursorMode("nav");

  if (prevPoints.length > 0) {
    state.points = prevPoints.map(p => new ol.Feature({
      geometry: new ol.geom.Point(p.xy),
      id: p.id,
      numero: p.numero,
      tipo: p.tipo,
      codigo: p.codigo,
      bloqueId: p.bloqueId || "T",
      bloques: p.bloques?.length ? p.bloques : ["T"],
      aperturasIds: p.aperturasIds,
      supervisorId: LEGACY_COLOR_TO_SUP[p.bloque] || "default",
      tipoEquipo: p.tipoEquipo,
      colorPersonalizado: p.colorPersonalizado
    }));
    ensureVectorLayer();
    refreshAll();
    autosaveNow();
  } else {
    refreshAll();
    openStartModal();
  }
})();
