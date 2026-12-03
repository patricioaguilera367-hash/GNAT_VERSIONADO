#!/usr/bin/env node
// R25b — estructura de la interfaz (S6, S7, S8), chequeo estático + vm (sin navegador).
//
// Fuente: odd/audits/ui-critique-2026-12-03.md y odd/tasks/remediacion-auditoria.md «R25».
//   S6 chips divididos por rol: alcance = control segmentado Todos|Postes|Aperturas(|Red), cableado al MISMO
//      estado de antes (columnFilters["tipo"], state.showNetworkPoles); filtros = desplegables con insignia;
//      filtros activos = fichas removibles derivadas de state.columnFilters/search + «Limpiar todo»;
//      «Columnas» pasa a ícono del encabezado (no es una píldora).
//   S7 un solo bloque colapsable «Catálogo GNAT» reemplaza la franja «GNAT · n/m» y las píldoras Precargar / Mapear todos.
//   S8 barra superior en tres capas (globales · contexto · ventana); «Red MT» → «Análisis MT»; «Zonas» de la
//      barra pasa a Vista como «Polígonos de zona»; bajo ~1100 px los rótulos pasan a íconos.
// El render real (conteos de filas, fichas, filas de la barra a 1180 y 1600 px) lo mide ui-structure-render-check.mjs.
//
//   node tools/harness/ui-structure-check.mjs <dir con src/>
// exit 0 verde · exit 1 rojo · exit 2 no se pudo leer el fuente
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";

const dir = process.argv[2];
if (!dir) { console.error("uso: node tools/harness/ui-structure-check.mjs <dir con src/>"); process.exit(2); }
let app, styles, core;
try {
  app = fs.readFileSync(path.join(dir, "src", "app.js"), "utf8").replace(/\r\n/g, "\n");
  styles = fs.readFileSync(path.join(dir, "src", "styles.js"), "utf8");
  core = fs.readFileSync(path.join(dir, "src", "table-core.js"), "utf8");
} catch (err) { console.error(`no se pudo leer el fuente: ${err.message}`); process.exit(2); }

let failures = 0;
const check = (name, ok, detail = "") => {
  if (!ok) { failures++; console.error(`ROJO: ${name}${detail ? ` — ${detail}` : ""}`); }
};

const balanced = (s, open, o, c) => {
  let depth = 0;
  for (let i = open; i < s.length; i++) {
    if (s[i] === o) depth++;
    else if (s[i] === c && --depth === 0) return i;
  }
  return -1;
};
const extractFn = (name) => {
  const anchor = app.indexOf(`function ${name}(`);
  if (anchor < 0) return "";
  const po = app.indexOf("(", anchor);
  const pc = balanced(app, po, "(", ")");
  const bo = app.indexOf("{", pc);
  const bc = balanced(app, bo, "{", "}");
  return bc < 0 ? "" : app.slice(anchor, bc + 1);
};
const at = (needle) => app.indexOf(needle);

// ---- S6 · lógica pura (vm): el alcance y las fichas se derivan del estado que ya filtra ----
const ctx = { window: {} };
try { vm.runInNewContext(core, ctx); } catch (err) { check("table-core.js carga en vm", false, err.message); }
const TC = ctx.window.__C_TABLE_CORE || {};
check("S6: table-core expone scopeOf, setScope y buildFilterTokens", ["scopeOf", "setScope", "buildFilterTokens"].every((k) => typeof TC[k] === "function"));
if (["scopeOf", "setScope", "buildFilterTokens"].every((k) => typeof TC[k] === "function")) {
  const S = (...a) => new Set(a);
  check("S6: sin filtro de tipo = Todos", TC.scopeOf(null) === "todos");
  check("S6: tipo {punto} = Postes", TC.scopeOf(S("punto")) === "postes");
  check("S6: tipo {apertura} = Aperturas", TC.scopeOf(S("apertura")) === "aperturas");
  check("S6: tipo {punto, apertura} = ningún segmento (mixto)", TC.scopeOf(S("punto", "apertura")) === "mixto");
  check("S6: tipo {remate} sigue siendo alcance Todos (Remates es otro filtro, combinable)", TC.scopeOf(S("remate")) === "todos");
  const eq = (a, b) => JSON.stringify(a && [...a].sort()) === JSON.stringify(b && [...b].sort());
  check("S6: elegir Aperturas escribe tipo={apertura}", eq(TC.setScope(null, "aperturas"), ["apertura"]));
  check("S6: elegir Postes reemplaza Aperturas y conserva Remates", eq(TC.setScope(S("apertura", "remate"), "postes"), ["punto", "remate"]));
  check("S6: elegir Todos borra la clave de tipo (null)", TC.setScope(S("punto"), "todos") === null);
  check("S6: elegir Todos conserva Remates", eq(TC.setScope(S("punto", "remate"), "todos"), ["remate"]));

  const colLabel = (c) => ({ zona: "Zona", estado: "Estado", sup: "Supervisor", tipo: "Tipo" }[c] || c);
  const valLabel = (c, k) => k.toUpperCase();
  const base = { columnFilters: new Map(), search: "", hiddenZoneAreas: 0, columnLabel: colLabel, valueLabel: valLabel };
  check("S6: sin filtros no hay fichas", TC.buildFilterTokens(base).length === 0);
  const two = TC.buildFilterTokens({ ...base, columnFilters: new Map([["zona", S("d")], ["estado", S("pendiente")]]) });
  check("S6: zona + estado dan dos fichas «Zona: D» y «Estado: PENDIENTE»", two.length === 2 && two[0].label === "Zona: D" && two[1].label === "Estado: PENDIENTE", JSON.stringify(two));
  check("S6: cada ficha dice qué quita (colId)", two.every((t) => t.kind === "column" && typeof t.colId === "string"));
  const srch = TC.buildFilterTokens({ ...base, search: "  F00 " });
  check("S6: la búsqueda de texto es una ficha", srch.length === 1 && srch[0].kind === "search" && /F00/.test(srch[0].label), JSON.stringify(srch));
  const areas = TC.buildFilterTokens({ ...base, hiddenZoneAreas: 2 });
  check("S6: las áreas de zona ocultas son una ficha", areas.length === 1 && areas[0].kind === "areas" && /2/.test(areas[0].label), JSON.stringify(areas));
  check("S6: el alcance puro (Postes/Aperturas) NO duplica ficha: ya está en el segmento", TC.buildFilterTokens({ ...base, columnFilters: new Map([["tipo", S("punto")]]) }).length === 0);
  const rem = TC.buildFilterTokens({ ...base, columnFilters: new Map([["tipo", S("punto", "remate")]]) });
  check("S6: tipo con Remates sí es ficha", rem.length === 1 && rem[0].colId === "tipo", JSON.stringify(rem));
  const hid = TC.buildFilterTokens({ ...base, valueLabel: (c, k) => (k === "vacio" ? "" : k.toUpperCase()), columnFilters: new Map([["estado", S("pendiente", "vacio")]]) });
  check("S6: un valor que ningún punto tiene no se nombra en la ficha («Estado: PENDIENTE», sin «Sin estado» fantasma)", hid.length === 1 && hid[0].label === "Estado: PENDIENTE", JSON.stringify(hid));
  const many = TC.buildFilterTokens({ ...base, columnFilters: new Map([["zona", S("a", "b", "c", "d", "e")]]) });
  check("S6: una ficha con muchos valores se acorta («+n»)", many.length === 1 && /\+2/.test(many[0].label), JSON.stringify(many));
}

// ---- S6 · fuente: segmentado, desplegables, fichas, Columnas ----
const controls = extractFn("renderFilterControls");
check("S6: renderFilterControls existe (reemplaza a renderFilterChips)", controls.length > 0 && at("renderFilterChips") < 0);
check("S6: el código de chips desapareció (makeChip, filterChips, toggleTypeChip, «Aperturas ✕»)", !/makeChip|filterChips|toggleTypeChip|Aperturas ✕/.test(app));
check("S6: control segmentado con Todos | Postes | Aperturas", /role", "group"|role = "group"/.test(controls) && ["Todos", "Postes", "Aperturas"].every((t) => controls.includes(`"${t}"`)));
check("S6: el segmentado usa setScope/scopeOf sobre columnFilters[\"tipo\"] (mismo estado que los chips)", /scopeOf\(/.test(controls) && /setScope\(/.test(controls) && /columnFilters\.(get|set|delete)\("tipo"\)/.test(controls));
check("S6: el segmento Red (n) sólo con postes de red y flipa state.showNetworkPoles", /getNetworkPoles\(\)\.length/.test(controls) && /Red \(\$\{/.test(controls) && /state\.showNetworkPoles = !state\.showNetworkPoles;/.test(controls));
check("S6: los segmentos son botones con aria-pressed (selección única visible)", /aria-pressed/.test(controls) && /class(Name)?\s*=?\s*[^;]*\bseg\b|"seg-btn|seg-btn/.test(controls));
check("S6: desplegables Supervisor, Zonas y Estados con insignia de cantidad que abren los popovers existentes",
  ["Supervisor", "Zonas", "Estados"].every((t) => controls.includes(`"${t}"`)) && /fbadge/.test(controls)
  && /openSupervisorsVisibilityPopover\b/.test(controls) && /openZonesVisibilityPopover\b/.test(controls) && /openStatusesVisibilityPopover\b/.test(controls));
check("S6: fichas derivadas de buildFilterTokens con state.columnFilters y state.search", /buildFilterTokens\(/.test(controls) && /columnFilters/.test(controls) && /state\.search/.test(controls));
check("S6: ficha removible (✕ con aria-label) y «Limpiar todo»", /ftoken/.test(controls) && /Limpiar todo/.test(controls) && /labelBtn\(/.test(controls));
check("S6: la fila de fichas se oculta sin filtros activos", /tokens\.length\s*(===|==)\s*0|!tokens\.length/.test(controls) && /hidden/.test(controls));
check("S6: «Limpiar todo» borra columnFilters, áreas ocultas y búsqueda",
  /columnFilters\.clear\(\)/.test(controls) && /hiddenZoneAreas\.clear\(\)/.test(controls) && /state\.search = ""/.test(controls));
check("S6: «Columnas» ya no es una píldora (sin «Columnas ▾»)", !/Columnas ▾/.test(app));
check("S6: «Columnas» es un botón de ícono con title y aria-label que abre openColumnsVisibilityPopover",
  /btnColumns/.test(app) && /labelBtn\(btnColumns/.test(app) && /openColumnsVisibilityPopover\(btnColumns\)/.test(app) && /setBtn\(btnColumns, "columns"/.test(app));
check("S6: estilos del segmentado, la insignia y la ficha (patrones distintos)", /\.seg\b/.test(styles) && /\.fbtn\b/.test(styles) && /\.fbadge\b/.test(styles) && /\.ftoken\b/.test(styles));

// ---- S7 · Catálogo GNAT ----
const catalog = extractFn("renderCatalogBlock");
check("S7: renderCatalogBlock existe y reemplaza a renderSyncQueueBar", catalog.length > 0 && at("renderSyncQueueBar") < 0 && at("syncQueueBar") < 0);
check("S7: título «Catálogo GNAT» y colapsado por defecto", /Catálogo GNAT/.test(catalog) && /let catalogOpen = false|catalogOpen = false/.test(app));
check("S7: la franja «GNAT · n/m» y la clase sync-queue-bar ya no existen", !/GNAT · \$\{/.test(app) && !/sync-queue-bar/.test(app) && !/sync-queue-bar/.test(styles));
check("S7: no quedan las píldoras «Precargar» ni «Mapear todos los postes» en los filtros", !/Mapear todos los postes/.test(controls) && !/Precargar/.test(controls));
check("S7: expandido: botones Precargar, Mapear todos, Pausar/Reanudar, Cancelar con title y aria-label",
  ["Precargar", "Mapear todos", "Pausar", "Reanudar", "Cancelar"].every((t) => catalog.includes(t)) && (catalog.match(/\bbtn\(/g) || []).length >= 5 && /labelBtn\(b, hint\)/.test(catalog));
check("S7: el estado colapsado se anuncia (aria-expanded) y muestra progreso compacto", /aria-expanded/.test(catalog) && /catalog-progress|<progress|catalog-bar/.test(catalog));
check("S7: la conducta de precarga no cambió (onPrefetchClick y la confirmación de Mapear siguen)", /function onPrefetchClick\(/.test(app) && /w\.confirm\("Busca todos los postes de GNAT/.test(app));
check("S7: estilos del bloque", /\.catalog-block\b/.test(styles));

// ---- S8 · barra superior ----
const order = ["btnArchivo = el(", "projNameInput = el(", "saveBadge = el(", "btnVista = el(", "btnAnalysisMt = el(", "btnFitAll = el(", "btnToggleDrawer = el(", "btnTableView = el(", "btnReview = el(", "btnCollapse = el(", "btnClose = el("].map(at);
check("S8: orden Archivo · nombre · guardado · Vista · Análisis MT · … · Tabla · Vista tabla · Por revisar · minimizar · cerrar", order.every((v, i) => v > 0 && (i === 0 || v > order[i - 1])), JSON.stringify(order));
check("S8: tres capas con contenedor propio (tb-global, tb-context, tb-window) y separador de ventana", ["tb-global", "tb-context", "tb-window"].every((c) => app.includes(`"${c}`)) && /tb-sep/.test(app));
check("S8: ya no existe «Red MT» como rótulo (sólo el nombre de carpeta del KML exportado)", app.split("\n").filter((l) => /Red MT/.test(l) && !/Red MT Desconectada/.test(l)).length === 0);
check("S8: «Análisis MT» con el conteo aclarado (seleccionados / visibles)", /Análisis MT/.test(app) && /seleccionado/.test(extractFn("renderTable")) && /visible/.test(extractFn("renderTable")));
check("S8: el botón «Zonas» de la barra desapareció (btnZonas)", !/btnZonas/.test(app));
check("S8: Vista trae el grupo «Polígonos de zona» y abre el administrador de zonas", /label: "Polígonos de zona"/.test(app) && /openZonePolygons\(\)/.test(app) && !/label: "Zonas", items/.test(app));
check("S8: todo botón de la barra tiene title y aria-label (labelBtn en Archivo, Vista, Análisis, Tabla, Vista tabla, Por revisar)",
  ["btnArchivo", "btnVista", "btnAnalysisMt", "btnToggleDrawer", "btnTableView"].every((b) => new RegExp(`labelBtn\\(${b},`).test(app)) && /labelBtn\(btnReview/.test(app));
check("S8: «Por revisar» muestra la cantidad como insignia que sobrevive a los íconos", /rev-badge/.test(app) && /rev-badge/.test(styles));
check("S8: bajo ~1100 px los rótulos pasan a íconos (clase tb-compact por ancho)", /tb-compact/.test(app) && /1100/.test(app) && /\.topbar\.tb-compact/.test(styles));
check("S8: la barra nunca salta a dos filas (nowrap)", /\.topbar\s*\{[^}]*flex-wrap:\s*nowrap/.test(styles));
check("S8: los atajos siguen: H pines, V tabla, L leyenda", /toggleHidePoles\(\)/.test(app) && /toggleTableView\(\)/.test(app) && /cycleLegendMode|setLegendMode/.test(app));

if (failures) { console.error(`\n${failures} chequeo(s) en rojo`); process.exit(1); }
console.log("ui-structure-check: todo verde");
