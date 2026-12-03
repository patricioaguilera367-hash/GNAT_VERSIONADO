// R24 — «Vista tabla» (Tabulator; escritura sólo por la puerta de R26): chequeo estático + vm, sin navegador.
//
// Pedido del humano (R24, odd/tasks/remediacion-auditoria.md): «debes basarte en la propia app,
// dado que hay datos que son rescatados de gnat y definimos canonicos y otros que no. lo mismo
// por un tema que están asociados a colores o otras zonas».
//
// Qué fija: (1) la biblioteca y su licencia viven en el repo y se inyectan ANTES de app.js;
// (2) lo nuevo no usa eval/new Function ni URLs remotas (MV3, script-src 'self'); (3) la vista
// no escribe por su cuenta (R26: sólo por applyTableEdits, ver table-edit-check); (4) las filas salen de las MISMAS funciones
// dueñas que el cajón y se identifican por posición, no por código; (5) el clic de fila tiene un
// solo dueño; (6) se destruye al cerrar. El render real lo mide ui-table-check.mjs.
//
//   node tools/harness/table-view-check.mjs <dir con src/>
//
// exit 0 todo verde · exit 1 alguna falla · exit 2 no se pudo leer el fuente
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";

const dir = process.argv[2];
if (!dir) {
  console.error("uso: node tools/harness/table-view-check.mjs <dir con src/>");
  process.exit(2);
}
const fail = [];
const ok = (cond, msg) => { if (!cond) fail.push(msg); };

// Los archivos que faltan son una falla del chequeo (rojo legible), no un volcado de pila.
const tryRead = (f) => {
  try { return fs.readFileSync(path.join(dir, "src", f), "utf8").replace(/\r\n/g, "\n"); } catch (error) { fail.push(`no se pudo leer src/${f}: ${error.code}`); return ""; }
};
const app = tryRead("app.js");
// En el repo background.js vive en src/; en un build, en la raíz (lo declara el manifest).
const bgPath = [path.join(dir, "src", "background.js"), path.join(dir, "background.js")].find((p) => fs.existsSync(p));
const bg = bgPath ? fs.readFileSync(bgPath, "utf8") : (fail.push("no se encontró background.js"), "");
const core = tryRead("table-view-core.js");
const vendor = tryRead("vendor-tabulator.js");
const vendorCss = tryRead("vendor-tabulator-css.js");
const styles = tryRead("styles.js");
const tableCore = tryRead("table-core.js");
let license = "";
try { license = fs.readFileSync(path.join(dir, "src", "vendor-tabulator.LICENSE.txt"), "utf8"); } catch { /* el build no lo lleva: sólo vive en el repo */ }
const isRepo = fs.existsSync(path.join(dir, "src", "manifest.template.json"));

// --- 1. La biblioteca vive en el repo, con licencia, y se inyecta antes de app.js -----------
const list = ((bg.match(/files:\s*\[([^\]]*)\]/) || [, ""])[1].match(/"[^"]+\.js"/g) || []).map((s) => s.slice(1, -1));
const at = (name) => list.indexOf(`src/${name}`);
for (const name of ["vendor-tabulator.js", "vendor-tabulator-css.js", "table-view-core.js"]) {
  ok(at(name) >= 0, `background.js no inyecta src/${name}`);
  ok(at(name) < at("app.js"), `src/${name} debe inyectarse ANTES de app.js (lista: ${list.join(",")})`);
}
ok(at("table-view-core.js") > at("table-core.js"), "table-view-core.js debe ir después de table-core.js");
ok(/^\/\* Tabulator 6\.7\.1 - MIT License \(see vendor-tabulator\.LICENSE\.txt\)\. Vendored unmodified\. \*\//.test(vendor), "vendor-tabulator.js debe empezar con su aviso de versión y licencia MIT");
ok((vendor.split("\n")[1] || "").startsWith("/* Tabulator v6.7.1"), "el cuerpo de vendor-tabulator.js debe ser el dist sin modificar (segunda línea = su cabecera)");
ok(/^\/\* Tabulator 6\.7\.1 CSS - MIT License\. Vendored unmodified\. \*\//.test(vendorCss) && /window\.__C_TABULATOR_CSS = "/.test(vendorCss), "vendor-tabulator-css.js debe asignar window.__C_TABULATOR_CSS como cadena");
if (isRepo) ok(/The MIT License/.test(license) && /Oli Folkerd/.test(license), "falta src/vendor-tabulator.LICENSE.txt con la licencia MIT de Tabulator");
// La biblioteca se expone en el window donde corre app.js (UMD -> globalThis).
ok(/"undefined"!=typeof globalThis\?globalThis:e\|\|self\)\.Tabulator=/.test(vendor), "el UMD de Tabulator ya no se adjunta a globalThis.Tabulator");

// --- 2. Lo nuevo (no vendor) sin eval, new Function ni URLs remotas -------------------------
const BEGIN = "// ===== R24 vista-tabla: inicio =====";
const END = "// ===== R24 vista-tabla: fin =====";
const bi = app.indexOf(BEGIN), ei = app.indexOf(END);
ok(bi >= 0 && ei > bi, "app.js debe delimitar la vista tabla con los marcadores R24 inicio/fin");
const region = bi >= 0 && ei > bi ? app.slice(bi, ei) : "";
for (const [label, text] of [["table-view-core.js", core], ["bloque R24 de app.js", region]]) {
  ok(!/\beval\s*\(/.test(text), `${label}: usa eval`);
  ok(!/new\s+Function\b/.test(text), `${label}: usa new Function`);
  ok(!/https?:\/\//.test(text), `${label}: contiene una URL remota`);
  ok(!/\bimport\s*\(/.test(text), `${label}: usa import() dinámico`);
}

// --- 3. Sin escritura propia (R26: la puerta única es applyTableEdits; pegar/rellenar/borrar siguen apagados) --------------------------------------------
ok(/new\s+(?:window\.)?Tabulator\(/.test(region), "el bloque R24 no instancia Tabulator");
for (const [rx, why] of [
  [/\beditor\s*:/, "una columna declara editor"],
  [/\beditable\s*:\s*true/, "editable: true"],
  [/headerFilter/, "filtro de encabezado de Tabulator (los filtros son los de la app)"],
  [/selectableRangeClearCells\s*:\s*true/, "Suprimir borraría celdas"],
  [/selectableRangeFill\s*:\s*true/, "el relleno escribiría celdas"],
  [/selectableRangeColumns\s*:\s*true/, "selectableRangeColumns:true rompe el arrastre de columnas (resultado.json del spike)"],
  [/clipboardPaste/, "opciones de pegado"],
  [/clipboard\s*:\s*true/, "clipboard:true también pega: debe ser \"copy\""],
  [/\.setValue\(|\.addRow\(|\.deleteRow\(|\.updateData\(/, "escribe filas por la API de Tabulator"],
  [/reactiveData\s*:\s*true/, "datos reactivos"]
]) ok(!rx.test(region + core), `solo lectura: ${why}`);
ok(/clipboard\s*:\s*"copy"/.test(region), "el portapapeles debe ser sólo copia: clipboard: \"copy\"");
ok(/selectableRange\s*:\s*1/.test(region), "falta selectableRange: 1 (selección de rango para copiar)");
ok(/selectableRangeColumns\s*:\s*false/.test(region), "selectableRangeColumns debe ser false");
ok(/popupContainer\s*:\s*/.test(region), "los popups deben usar popupContainer dentro del shadow root");
ok(/Enter/.test(region) && /stopPropagation/.test(region), "Enter sobre una columna sin editor lanza en Tabulator: la vista debe interceptar esas teclas");
ok(/\.destroy\(\)/.test(region) && /\.remove\(\)/.test(region), "al cerrar hay que destruir la instancia y quitar el DOM");
ok(/tableView\s*=\s*null/.test(region), "al cerrar el estado de la vista debe quedar en null (sin fugas)");

// --- 4. Mismas funciones dueñas, filas por posición ----------------------------------------
ok(/index\s*:\s*"key"/.test(region), "las filas de Tabulator deben indexarse por `key`, no por código");
ok(/getFilteredPoints\(\)/.test(region) && /getVisibleNetworkPoles\(\)/.test(region), "las filas deben salir de getFilteredPoints() y getVisibleNetworkPoles() (el mismo pipeline del cajón)");
ok(/TV\.buildRows\(/.test(region) && /columnValues/.test(region) && /getPointColor/.test(region), "buildRows debe recibir columnValues y getPointColor de table-core");
ok(/orderedTableColumns\(\)/.test(app.slice(app.indexOf("const visibleTableColumns")).slice(0, 400)), "visibleTableColumns debe partir de orderedTableColumns()");
ok(/visibleTableColumns\(\)/.test(region), "las columnas de la vista deben salir de visibleTableColumns()");
ok((app.match(/const columns = visibleTableColumns\(\)/g) || []).length === 1, "renderTable debe usar visibleTableColumns() (un solo dueño de qué columnas se ven)");
ok(!/getPointZoneIds|supervisors\.get|statuses\.get|distMeters|coci3f|deviceDisplay/.test(core), "table-view-core no debe recalcular zona/sup/estado/dist/coci: eso es de columnValues");
ok(!/colorBy|HIGH_CONTRAST_PALETTE|UNASSIGNED_ZONE_COLOR/.test(core), "table-view-core no debe decidir colores: eso es de getPointColor");
ok(/networkPoleRow/.test(region), "los postes de red deben envolverse con networkPoleRow (la interfaz get(k) que entiende columnValues)");
ok(/networkPoleRow/.test(tableCore.slice(tableCore.indexOf("return { unionNetworkPoles"))), "createTableCore debe exportar networkPoleRow");

// El clic de fila: un solo dueño (R24·S4). El cajón y la vista llaman a la misma función.
ok((app.match(/state\.lastTouchedIdx = idx;/g) || []).length === 2, "la lógica de selección suave debe estar escrita una vez (onPointRowClick), no copiada en la vista");
ok(/function onPointRowClick\(/.test(app), "falta onPointRowClick");
ok((app.match(/onPointRowClick\(/g) || []).length >= 3, "tanto el cajón como la vista tabla deben llamar a onPointRowClick");
ok(/panIfOutsideView\(/.test(app.slice(app.indexOf("function onPointRowClick"), app.indexOf("function onPointRowClick") + 2500)), "onPointRowClick debe panear con panIfOutsideView");
ok(/function focusNetworkPole\(/.test(app) && (app.match(/focusNetworkPole\(/g) || []).length >= 3, "el clic en un poste de red debe tener un solo dueño (focusNetworkPole) usado por el cajón y la vista");
ok(/function sortPoints\(/.test(app) && (app.match(/sortPoints\(/g) || []).length >= 3, "el orden por defecto de la vista debe ser el del cajón (sortPoints, un solo dueño)");
ok(/scheduleTableViewRefresh\(\)/.test(app.slice(app.indexOf("function renderTable"), app.indexOf("function renderContextActionBar"))), "renderTable debe avisar a la vista (refresco con throttle)");
ok(/ev\.key\.toLowerCase\(\) === "v"/.test(app), "falta el atajo V de la Vista tabla");
ok(/Vista tabla \(V\)/.test(app), "el control y el menú deben anotar el atajo: «Vista tabla (V)»");
ok(/\.tv-panel/.test(styles), "styles.js no define .tv-panel");

// --- 5. Comportamiento real de table-view-core con el table-core real -----------------------
const ctx = vm.createContext({ console });
ctx.window = ctx;
ctx.globalThis = ctx;
ctx.__fail = [];
try {
  vm.runInContext([tryRead("catalogs.js"), tableCore, core, `
  const TV = window.__C_TABLE_VIEW;
  const J = JSON.stringify;
  const ok2 = (c, m) => { if (!c) __fail.push(m); };
  const state = { zones: new Map([["F", { id: "F", name: "Faena", color: "#16A34A" }], ["T", { id: "T", name: "Trabajo", color: "#2563EB" }]]),
    columnFilters: new Map(), filterSups: new Set(), colorBy: "zona",
    supervisors: new Map([["cc", { id: "cc", initials: "CC", name: "Cesar", color: "#0EA5E9" }]]),
    statuses: new Map([["pendiente", { id: "pendiente", name: "Pendiente", color: "#F59E0B" }]]), points: [] };
  const env = { state, isHex: (s) => /^#[0-9a-f]{3,8}$/i.test(String(s)), getPointCode: (f) => String(f.get("codigo") || ""),
    UNASSIGNED_ZONE_COLOR: "#94A3B8", OPENING_COLOR: "#DC2626", EMPTY_FILTER_KEY: "__E__", LEGACY_COLOR_TO_SUP: {}, HIGH_CONTRAST_PALETTE: ["#111111"],
    DEFAULT_SUPERVISORS: [{ id: "default", initials: "--", name: "Sin asignar", color: "#64748B" }], foldText: window.__C_CATALOGS.foldText };
  const api = window.__C_TABLE_CORE.createTableCore(env);
  const feat = (m) => ({ get: (k) => m[k] });
  // Un poste y su equipo de apertura comparten código (R22): la llave no puede ser el código.
  const poste = feat({ id: "a", codigo: "FZ0001", numero: "1", tipo: "PUNTO", bloqueId: "F", bloques: ["F", "T"], supervisorId: "cc", estadoEjec: "pendiente", gnatMeta: { deviceDisplay: "Seccionador", distMeters: 12.4, coci3f: "3.2" } });
  const apert = feat({ id: "b", codigo: "FZ0001", numero: "", tipo: "APERTURA", bloqueId: "D", supervisorId: "cc" });
  state.points = [poste, apert];
  const deps = { columnValues: api.columnValues, getPointColor: api.getPointColor, indexOf: (f) => state.points.indexOf(f),
    zoneMeta: (id) => state.zones.get(id), supMeta: (f) => state.supervisors.get(api.getSupId(f)) || env.DEFAULT_SUPERVISORS[0],
    statusMeta: (f) => state.statuses.get(f.get("estadoEjec") || "pendiente") };
  const pole = { code: "FZ0099", lonlat: [-100.5, -30.5], coci3f: "4.1", sseeCode: "", origen: "precarga" };
  ok2(typeof api.networkPoleRow === "function", "createTableCore no devolvió networkPoleRow");
  const build = () => TV.buildRows([poste, apert, api.networkPoleRow(pole)], deps);
  const rows = build();
  ok2(rows.length === 3, "3 filas = " + rows.length);
  ok2(new Set(rows.map((r) => r.key)).size === 3, "las llaves deben ser únicas aunque dos filas compartan código: " + J(rows.map((r) => r.key)));
  ok2(rows[0].codigo === rows[1].codigo && rows[0].key !== rows[1].key, "poste y apertura con el mismo código deben tener llaves distintas");
  ok2(rows[0].key === "p0" && rows[1].key === "p1" && rows[2].key === "nFZ0099", "llaves = posición / código de poste de red: " + J(rows.map((r) => r.key)));
  ok2(rows[0].kind === "punto" && rows[1].kind === "apertura" && rows[2].kind === "red", "kind: " + J(rows.map((r) => r.kind)));
  for (const id of ["numero", "codigo", "sup", "estado", "equipo", "dist", "coci"]) {
    ok2(rows[0][id] === String(api.columnValues(poste, id)[0]), "columna " + id + " debe ser columnValues: " + rows[0][id] + " vs " + api.columnValues(poste, id)[0]);
  }
  ok2(rows[0].zona === "F, T" && J(rows[0].zonas.map((z) => z.id)) === '["F","T"]' && rows[0].zonas[0].color === "#16A34A", "zonas con su color: " + J(rows[0].zonas));
  ok2(rows[0].dist === "12 m" && rows[0].equipo === "Seccionador" && rows[0].coci === "3.2", "dist/equipo/coci vienen de columnValues: " + J(rows[0]));
  ok2(rows[0].color === api.getPointColor(poste) && rows[1].color === "#DC2626", "color = getPointColor: " + rows[0].color + "/" + rows[1].color);
  ok2(rows[0].supColor === "#0EA5E9" && rows[0].estadoColor === "#F59E0B", "colores de sup/estado: " + J(rows[0]));
  ok2(rows[2].sup === "" && rows[2].estado === "" && rows[2].coci === "4.1" && rows[2].color === "", "un poste de red no tiene supervisor ni estado: " + J(rows[2]));
  ok2(TV.rowsSignature(rows) === TV.rowsSignature(build()), "la firma de filas iguales debe ser igual");
  state.colorBy = "estado";
  ok2(TV.rowsSignature(rows) !== TV.rowsSignature(build()), "cambiar el color por debe cambiar la firma");

  const TABLE_COLUMNS = [{ id: "check", label: "", width: "30px" }, { id: "numero", label: "N°", width: "44px", sortKey: "numero", numeric: true }, { id: "codigo", label: "Código", sortKey: "codigo" },
    { id: "zona", label: "Zona", width: "100px", sortKey: "zona" }, { id: "dist", label: "Dist.", width: "68px", sortKey: "dist", numeric: true }];
  const cols = TV.buildColumns(TABLE_COLUMNS, { zona: () => "x" });
  ok2(J(cols.map((c) => c.field)) === '["numero","codigo","zona","dist"]', "columnas = las de la app sin la casilla y en su orden: " + J(cols.map((c) => c.field)));
  ok2(cols.every((c) => !("editor" in c) && !("headerFilter" in c) && !("editable" in c) && !("cellEdited" in c)), "sin editSpecs ninguna columna declara editor ni filtro de encabezado");
  const ed = TV.buildColumns(TABLE_COLUMNS, {}, { numero: { editable: true, editor: "input" }, dist: { locked: true, reason: "porque si" } });
  ok2(ed[0].editor === "input" && typeof ed[0].editable === "function" && !ed[3].editor && ed[3].cssClass === "tv-locked" && ed[3].headerTooltip === "porque si" && typeof ed[3].formatter === "function", "con editSpecs: la columna editable lleva editor y la bloqueada candado + tooltip: " + J(ed.map((c) => [c.editor, c.cssClass])));
  ok2(cols[2].formatter && !cols[1].formatter, "el formateador se aplica sólo a la columna que lo pidió");
  ok2(cols[1].minWidth === 140 && cols[1].width === undefined, "la columna elástica no tiene ancho fijo y conserva su piso");
  ok2(cols[3].sorter === "number" && cols[3].hozAlign === "right", "dist ordena como número y se alinea a la derecha: " + J(cols[3]));
  ok2(J(TV.buildColumns([], {})) === "[]", "sin columnas -> []");
  `].join("\n;\n"), ctx, { filename: "table-view-vm.js" });
  for (const m of ctx.__fail) fail.push(m);
} catch (error) {
  fail.push(`la carga de table-view-core/table-core tiró: ${error.message}`);
}

ok(app.includes('const holder = window.document.createElement("div");'), "el contenedor de Tabulator se crea con el documento de arriba: Tabulator valida instanceof HTMLElement de su propia ventana (con el del iframe falla: Invalid element provided)");
console.log(JSON.stringify({ modulo: "table-view", checks: fail.length === 0 ? "ok" : "fail", fail }, null, 2));
process.exit(fail.length === 0 ? 0 : 1);
