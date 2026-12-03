// R26·S4 — Pegar, rellenar y borrar en la Vista tabla, SOLO por la puerta applyTableEdits: chequeo estático + vm.
//
// Pedido del humano (R26 S4, odd/tasks/remediacion-auditoria.md): «Pegar y rellenar: vista previa «se aplican N,
// se omiten M (motivo)» antes de aplicar; por identidad de fila (no por posición) aunque haya filtro u orden; no
// se crean puntos al pegar; separador decimal chileno, comillas y saltos de línea de Excel; valores de catálogo
// en tres niveles ...; el pegado y el borrado por rango NUNCA saltan un campo bloqueado (el test del bloqueo se
// escribe primero).» El render real lo mide ui-table-paste-check.mjs.
//
// Qué fija: (1) BLOQUEO: pegar / rellenar / borrar sobre columnas bloqueadas (equipo, dist, coci, coordenadas) deja
// los datos intactos y se informa como omitido; borrar un código se rechaza; (2) lector TSV tolerante a Excel;
// (3) decimal chileno; (4) mapeo por IDENTIDAD de fila con orden y filtro; (5) catálogo en tres niveles y nunca
// crear sin elección explícita; (6) estático: los tres caminos de app.js pasan por la puerta (sin escribir por
// su cuenta), un lote de historial/deshacer y UN refresco por operación.
//
//   node tools/harness/table-paste-check.mjs <dir con src/>     (por defecto: el repo)
//
// exit 0 todo verde · exit 1 alguna falla · exit 2 no se pudo leer el fuente
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";

const dir = process.argv[2] || path.resolve(import.meta.dirname, "../..");
const fail = [];
const ok = (cond, msg) => { if (!cond) fail.push(msg); };
const read = (f) => {
  try { return fs.readFileSync(path.join(dir, "src", f), "utf8").replace(/\r\n/g, "\n"); } catch (e) { console.error(`no se pudo leer src/${f}: ${e.code}`); process.exit(2); }
};
const app = read("app.js");
const extractFn = (name) => {
  const start = app.indexOf(`function ${name}(`);
  if (start < 0) return null;
  const open = app.indexOf("{", app.indexOf(")", start));
  let depth = 0;
  for (let i = open; i < app.length; i++) {
    if (app[i] === "{") depth++;
    else if (app[i] === "}" && --depth === 0) return app.slice(start, i + 1);
  }
  return null;
};
const J = (v) => JSON.stringify(v);

// --- 1. Estático -------------------------------------------------------------------------------
const gate = extractFn("applyTableEdits");
ok(gate !== null, "app.js no define applyTableEdits");
if (gate) {
  ok(/dryRun/.test(gate), "la puerta debe tener modo dryRun (vista previa sin escribir)");
  ok(gate.indexOf("dryRun") < gate.indexOf("pushUndoSnapshot("), "dryRun debe resolverse ANTES de dejar el paso de deshacer");
  ok((gate.match(/refreshAll\(/g) || []).length === 1, "la puerta debe refrescar UNA sola vez por operación");
}
for (const name of ["tvPaste", "tvFillRange", "tvClearRange", "tvRunEdit"]) {
  const fn = extractFn(name);
  ok(fn !== null, `app.js no define ${name}`);
  if (!fn) continue;
  ok(!/\.set\(|TE_WRITERS|writeZone\(|writeSupervisor\(|writeStatus\(|pushUndoSnapshot\(|beginHistory\(|refreshAll\(/.test(fn), `${name} escribe por su cuenta: debe pasar sólo por la puerta`);
  if (name !== "tvRunEdit") ok(/tvRunEdit\(/.test(fn), `${name} debe pasar por tvRunEdit (puerta + vista previa)`);
}
const runEdit = extractFn("tvRunEdit") || "";
ok(/applyTableEdits\(/.test(runEdit) && /dryRun\s*:\s*true/.test(runEdit), "tvRunEdit debe simular (dryRun) por la puerta antes de aplicar");
ok(/"paste"/.test(app.slice(app.indexOf("R24 vista-tabla: inicio"))), "la vista debe escuchar el evento paste");
const region = app.slice(app.indexOf("// ===== R24 vista-tabla: inicio ====="), app.indexOf("// ===== R26 puerta de escritura: fin ====="));
ok(/clipboard\s*:\s*"copy"/.test(region) && /selectableRangeFill\s*:\s*false/.test(region) && /selectableRangeClearCells\s*:\s*false/.test(region), "los métodos de pegado/relleno/borrado de Tabulator deben seguir apagados");
ok(/Ctrl\+V/.test(region) && /rellen/i.test(region), "el texto de ayuda de la vista debe mencionar pegar (Ctrl+V) y rellenar");
ok(/createZone\(/.test(region) && /createStatus\(/.test(region), "crear valores nuevos debe reutilizar createZone / createStatus");

// --- 2. vm: el núcleo con la política real -------------------------------------------------------
const ctx = vm.createContext({ console });
ctx.window = ctx;
ctx.globalThis = ctx;
for (const f of ["field-policy-core.js", "catalogs.js", "reconcile-core.js", "history-core.js", "table-edit-core.js"]) vm.runInContext(read(f), ctx, { filename: f });
const TE = ctx.__C_TABLE_EDIT;
ok(Boolean(TE), "table-edit-core.js no dejó window.__C_TABLE_EDIT");

const catalogs = {
  zones: [{ id: "F", name: "Faena" }, { id: "T", name: "Trabajo Nocturno" }],
  supervisors: [{ id: "cc", name: "César Cáceres", initials: "CC" }, { id: "default", name: "Sin asignar", initials: "--" }],
  statuses: [{ id: "pendiente", name: "Pendiente" }, { id: "ejecutado", name: "Ejecutado" }]
};
const mkRows = () => ({
  p0: { idx: 0, kind: "punto", tipo: "PUNTO", codigo: "F100", numero: 1, rolPT: "", bloqueId: "", supervisorId: "default", estadoEjec: "pendiente", colorPersonalizado: "", codigoTerreno: "", equipo: "EQ0", dist: "10", coci: "1" },
  p1: { idx: 1, kind: "punto", tipo: "PUNTO", codigo: "F200", numero: 2, rolPT: "", bloqueId: "F", supervisorId: "cc", estadoEjec: "pendiente", colorPersonalizado: "", codigoTerreno: "", equipo: "EQ1", dist: "20", coci: "2" },
  p2: { idx: 2, kind: "punto", tipo: "PUNTO", codigo: "F300", numero: 3, rolPT: "", bloqueId: "", supervisorId: "default", estadoEjec: "pendiente", colorPersonalizado: "", codigoTerreno: "", equipo: "EQ2", dist: "30", coci: "3" },
  p3: { idx: 3, kind: "punto", tipo: "PUNTO", codigo: "F400", numero: 4, rolPT: "", bloqueId: "", supervisorId: "default", estadoEjec: "pendiente", colorPersonalizado: "", codigoTerreno: "", equipo: "EQ3", dist: "40", coci: "4" }
});
const mkDeps = (rows) => ({
  rowOf: (k) => rows[k] || null,
  catalogs: () => catalogs,
  normalizeCode: (raw) => { const c = String(raw).trim().toUpperCase(); return /^\d+$/.test(c) ? "F" + c : c; },
  points: () => Object.entries(rows).map(([k, r]) => ({ id: k, code: r.codigo, tipo: r.tipo })),
  describe: (k) => `«${rows[k].codigo}»`,
  currentValue: (k, field) => rows[k]?.[field] ?? ""
});

if (TE && ["parseTSV", "parseNumberCL", "editDistance", "resolveCatalog3", "pasteCells", "resolveBatch", "fillCells", "clearCells"].every((n) => typeof TE[n] === "function")) {
  // ---- 2a. BLOQUEO (el test que se escribió primero): pegar / rellenar / borrar sobre bloqueadas
  const LOCKED = ["equipo", "dist", "coci", "sseeCode", "geometry", "lat", "lon"];
  const rows = mkRows();
  const before = J(rows);
  const keys = ["p0", "p1", "p2", "p3"];
  const asPaste = TE.pasteCells(LOCKED.map((_, i) => ["x" + i, "y" + i]), { rowKeys: keys, columns: LOCKED, startRow: 0, startCol: 0 });
  const rPaste = TE.resolveBatch(asPaste.cells, catalogs, {});
  const planPaste = TE.plan(rPaste.changes, mkDeps(rows));
  ok(planPaste.accepted.length === 0, "pegar sobre columnas bloqueadas: nada se acepta");
  ok(planPaste.skipped.length === asPaste.cells.length && planPaste.skipped.every((s) => s.reason.length > 10), `pegar sobre bloqueadas: cada celda se informa omitida con motivo (${planPaste.skipped.length}/${asPaste.cells.length})`);
  const fill = TE.fillCells({ rowKeys: keys, columns: LOCKED, source: { startRow: 0, endRow: 0, startCol: 0, endCol: LOCKED.length - 1 }, direction: "down", count: 3 }, (k, c) => rows[k][c] ?? "v");
  const planFill = TE.plan(TE.resolveBatch(fill.cells, catalogs, {}).changes, mkDeps(rows));
  ok(fill.cells.length === 3 * LOCKED.length && planFill.accepted.length === 0 && planFill.skipped.length === fill.cells.length, "rellenar sobre bloqueadas: todo omitido");
  const del = TE.clearCells({ rowKeys: keys, columns: LOCKED, startRow: 0, endRow: 3, startCol: 0, endCol: LOCKED.length - 1 });
  const planDel = TE.plan(TE.resolveBatch(del.cells, catalogs, {}).changes, mkDeps(rows));
  ok(planDel.accepted.length === 0 && planDel.skipped.length === del.cells.length && del.cells.length === 4 * LOCKED.length, "borrar sobre bloqueadas: todo omitido");
  ok(J(rows) === before, "pegar/rellenar/borrar sobre bloqueadas dejó los datos intactos");
  const delCode = TE.plan(TE.resolveBatch(TE.clearCells({ rowKeys: keys, columns: ["codigo"], startRow: 0, endRow: 1, startCol: 0, endCol: 0 }).cells, catalogs, {}).changes, mkDeps(rows));
  ok(delCode.accepted.length === 0 && /vac/.test(delCode.skipped[0]?.reason || ""), "borrar un código se rechaza");
  const delFree = TE.plan(TE.resolveBatch(TE.clearCells({ rowKeys: keys, columns: ["numero"], startRow: 0, endRow: 1, startCol: 0, endCol: 0 }).cells, catalogs, {}).changes, mkDeps(rows));
  ok(delFree.accepted.length === 2 && delFree.accepted.every((a) => a.value === ""), "borrar un campo libre lo deja vacío");

  // ---- 2b. lector TSV tolerante a Excel
  ok(J(TE.parseTSV("a\tb\nc\td")) === J([["a", "b"], ["c", "d"]]), "TSV simple");
  ok(J(TE.parseTSV("a\tb\r\nc\td\r\n")) === J([["a", "b"], ["c", "d"]]), "TSV con CRLF y salto final de Excel");
  ok(J(TE.parseTSV('"x\ny"\t"p""q"\tz\n')) === J([["x\ny", 'p"q', "z"]]), "TSV con comillas, salto de línea dentro de la celda y comilla escapada");
  ok(J(TE.parseTSV('"a\tb"\tc')) === J([["a\tb", "c"]]), "TSV con tabulador dentro de comillas");
  ok(J(TE.parseTSV("a\t\tc")) === J([["a", "", "c"]]), "TSV con celda vacía en medio");
  ok(J(TE.parseTSV("hola")) === J([["hola"]]), "TSV de un solo valor");
  ok(J(TE.parseTSV("")) === J([]), "TSV vacío = sin filas");
  ok(J(TE.parseTSV('ab"c\td')) === J([['ab"c', "d"]]), "una comilla en medio de la celda es literal");
  ok(J(TE.parseTSV("a\n\nb")) === J([["a"], [""], ["b"]]), "una fila vacía intermedia se conserva (identidad de fila)");

  // ---- 2c. decimal y miles chilenos
  for (const [raw, exp] of [["1.234", "1234"], ["1.234,5", "1234.5"], ["12,0", "12"], ["7", "7"], [" 8 ", "8"], ["1,5", "1.5"], ["abc", "abc"], ["1.5", "1.5"], ["1.234.567", "1234567"]]) ok(TE.parseNumberCL(raw) === exp, `parseNumberCL(«${raw}») = «${TE.parseNumberCL(raw)}», esperado «${exp}»`);
  const numPlan = (raw) => TE.plan([{ key: "p0", field: "numero", value: raw }], mkDeps(mkRows()));
  ok(numPlan("1.234").accepted[0]?.value === 1234, "numero «1.234» (miles chilenos) = 1234");
  ok(numPlan("12,0").accepted[0]?.value === 12, "numero «12,0» (decimal chileno entero) = 12");
  ok(numPlan("12,5").accepted.length === 0 && numPlan("12,5").skipped.length === 1, "numero «12,5» no es entero: se omite");

  // ---- 2d. distancia de edición
  ok(TE.editDistance("kitten", "sitting") === 3 && TE.editDistance("", "abc") === 3 && TE.editDistance("faena", "faena") === 0 && TE.editDistance("ab", "ba") === 2, "editDistance (Levenshtein)");

  // ---- 2e. identidad de fila con orden y filtro
  const view = { rowKeys: ["p3", "p1", "p0", "p2"], columns: ["numero", "zona", "estado"] };
  const pc = TE.pasteCells([["1", "F"], ["2", "T"], ["3", ""]], { ...view, startRow: 1, startCol: 0 });
  ok(J(pc.cells.map((c) => [c.key, c.column])) === J([["p1", "numero"], ["p1", "zona"], ["p0", "numero"], ["p0", "zona"], ["p2", "numero"], ["p2", "zona"]]), `pegado por identidad (orden descendente): ${J(pc.cells.map((c) => c.key))}`);
  const pf = TE.pasteCells([["1"], ["2"]], { rowKeys: ["p3", "p0"], columns: ["numero"], startRow: 0, startCol: 0 });
  ok(J(pf.cells.map((c) => c.key)) === J(["p3", "p0"]), "pegado con filtro activo: sólo las filas visibles, no la posición en state.points");
  const over = TE.pasteCells([["1", "2"], ["3", "4"], ["5", "6"]], { rowKeys: ["p3", "p0"], columns: ["numero"], startRow: 1, startCol: 0 });
  ok(over.cells.length === 1 && over.cells[0].key === "p0" && over.outside > 0, `lo que cae fuera de la tabla no crea puntos: se cuenta aparte (${over.outside})`);
  const single = TE.pasteCells([["9"]], { ...view, startRow: 0, startCol: 0, rangeRows: 2, rangeCols: 2 });
  ok(single.cells.length === 4 && single.cells.every((c) => c.raw === "9"), "un solo valor sobre un rango lo rellena entero");

  // ---- 2f. catálogo en tres niveles
  const l1 = TE.resolveCatalog3(catalogs.zones, "  faena ");
  ok(l1.level === 1 && l1.entry.id === "F" && l1.changed === true, "nivel 1: igual salvo mayúsculas/espacios → normaliza y avisa");
  ok(TE.resolveCatalog3(catalogs.zones, "Faena").changed === false, "nivel 1 exacto: no hay nada que avisar");
  ok(TE.resolveCatalog3(catalogs.statuses, "ejecutadó").level === 1 || TE.resolveCatalog3(catalogs.statuses, "ejecutadó").level === 2, "tilde de más: nivel 1 o 2, nunca silencioso");
  ok(TE.resolveCatalog3(catalogs.statuses, "EJECUTADO").level === 1, "mayúsculas → nivel 1");
  const l2 = TE.resolveCatalog3(catalogs.zones, "Faenaa");
  ok(l2.level === 2 && l2.entry.id === "F" && l2.distance === 1, `nivel 2: typo → propone (${J(l2)})`);
  ok(TE.resolveCatalog3(catalogs.zones, "Trabajo Nocturnp").level === 2 && TE.resolveCatalog3(catalogs.statuses, "Pendient").level === 2, "nivel 2: otros typos");
  ok(TE.resolveCatalog3(catalogs.zones, "Fae").level === 3, "distancia 2 pero similitud < 80%: no se propone");
  ok(TE.resolveCatalog3(catalogs.zones, "Zzzzzz").level === 3 && TE.resolveCatalog3(catalogs.zones, "G").level === 3, "nivel 3: no existe");
  const tie = TE.resolveCatalog3([{ id: "a1", name: "Norte1" }, { id: "a2", name: "Norte2" }], "Norte3");
  ok(tie.level === 3, "dos casi-iguales a la misma distancia: no hay mejor único → nivel 3");

  // ---- 2g. lote: resolveBatch y la regla «nunca crear sin elección»
  const cells = [
    { key: "p0", column: "zona", raw: "faena" },
    { key: "p1", column: "zona", raw: "Faenaa" },
    { key: "p2", column: "zona", raw: "Faenaa" },
    { key: "p3", column: "estado", raw: "En revision" },
    { key: "p0", column: "estado", raw: "En revision" },
    { key: "p1", column: "sup", raw: "Pedro" }
  ];
  const b0 = TE.resolveBatch(cells, catalogs, {});
  ok(b0.notes.normalized.length === 1 && b0.notes.normalized[0].to === "Faena", "se avisa la normalización de nivel 1");
  ok(b0.notes.proposals.length === 1 && b0.notes.proposals[0].count === 2 && b0.notes.proposals[0].entry.id === "F", "una propuesta por valor distinto (2 celdas)");
  ok(b0.notes.unknown.length === 2 && b0.notes.unknown.find((u) => u.column === "estado").count === 2, "un grupo por (columna, valor) desconocido");
  ok(b0.notes.unknown.find((u) => u.column === "estado").canCreate === true && b0.notes.unknown.find((u) => u.column === "sup").canCreate === false, "sólo se ofrece crear en lo que la app ya puede crear (zona/estado; no supervisor)");
  ok(!b0.creates.length, "sin elección explícita NO se crea nada");
  ok(b0.changes.filter((c) => c.field === "zona").length === 3 && b0.changes.find((c) => c.key === "p1").value === "F", "por defecto la propuesta va marcada (corrige a la entrada existente)");
  ok(!b0.changes.some((c) => c.field === "estado" || c.field === "sup") && b0.skipped.length === 3 && b0.skipped.every((s) => /existe/.test(s.reason)), "lo desconocido sin elección se omite con motivo");
  const uid = b0.notes.unknown.find((u) => u.column === "estado").id;
  const pid = b0.notes.proposals[0].id;
  const b1 = TE.resolveBatch(cells, catalogs, { proposals: { [pid]: false } });
  ok(b1.changes.filter((c) => c.field === "zona").length === 1 && b1.skipped.some((s) => /corrección/.test(s.reason)), "propuesta desmarcada: se omite con motivo");
  const b2 = TE.resolveBatch(cells, catalogs, { unknown: { [uid]: { mode: "create" } } });
  ok(b2.creates.length === 1 && b2.creates[0].column === "estado" && b2.creates[0].name === "En revision", "elegir crear: se pide UNA creación por valor distinto");
  const b3 = TE.resolveBatch(cells, catalogs, { unknown: { [uid]: { mode: "map", target: "ejecutado" } } });
  ok(b3.changes.filter((c) => c.field === "estado").every((c) => c.value === "ejecutado") && !b3.creates.length, "elegir mapear: usa la entrada existente");
  const supUid = b0.notes.unknown.find((u) => u.column === "sup").id;
  ok(TE.resolveBatch(cells, catalogs, { unknown: { [supUid]: { mode: "create" } } }).creates.length === 0, "supervisor no se crea ni eligiéndolo (la app no lo permite)");
  const b4 = TE.resolveBatch(cells, catalogs, { unknown: { [uid]: { mode: "create" } } });
  const planCreate = TE.plan(b4.changes, { ...mkDeps(mkRows()), catalogs: () => ({ ...catalogs, statuses: [...catalogs.statuses, { id: "__nuevo", name: "En revision" }] }) });
  ok(planCreate.accepted.filter((a) => a.field === "estadoEjec").length === 2, "la simulación con la entrada virtual acepta las celdas de la creación elegida");
}

if (!TE || !["parseTSV", "resolveBatch", "fillCells", "clearCells"].every((n) => typeof TE[n] === "function")) fail.push("table-edit-core.js no expone el pegado/relleno/borrado");
console.log(J({ modulo: "table-paste", checks: fail.length === 0 ? "ok" : "fail", fail }));
process.exit(fail.length === 0 ? 0 : 1);
