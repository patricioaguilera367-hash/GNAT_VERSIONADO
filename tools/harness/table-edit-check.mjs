// R26·S1-S3 — Puerta de escritura de la Vista tabla (applyTableEdits): chequeo estático + vm, sin navegador.
//
// Pedido del humano (R26, odd/tasks/remediacion-auditoria.md): «Una sola puerta de escritura
// (applyTableEdits): toda edición de la Vista tabla ... pasa por ella; ningún método de Tabulator escribe
// datos por su cuenta». El render real lo mide ui-table-edit-check.mjs.
//
// Qué fija: (1) la política de campos manda: lo bloqueado (A, D, coordenada, H) se rechaza con motivo;
// (2) validación de número / color / catálogo (id o nombre sin importar mayúsculas ni tildes; lo desconocido
// se omite con motivo); (3) UN lote de historial y UN paso de deshacer por llamada; (4) el código es único
// entre POSTES (no entre aparatos de apertura) y un choque nombra a las dos filas; (5) el pegado, el relleno
// y el borrado por rango de Tabulator siguen apagados (R26b).
//
//   node tools/harness/table-edit-check.mjs <dir con src/>     (por defecto: el repo)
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

// Texto de una función de app.js por balance de llaves (empieza en «function name(»).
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

// --- 1. Estático -------------------------------------------------------------------------------
const gate = extractFn("applyTableEdits");
ok(gate !== null, "app.js no define applyTableEdits");
if (gate) {
  ok((gate.match(/pushUndoSnapshot\(/g) || []).length === 1, "applyTableEdits debe dejar exactamente UN pushUndoSnapshot");
  ok((gate.match(/beginHistory\(/g) || []).length === 1 && (gate.match(/\.commit\(/g) || []).length === 1, "applyTableEdits debe abrir y cerrar exactamente UN lote de historial");
  ok(/TE\.plan\(/.test(gate), "applyTableEdits debe decidir con table-edit-core (plan)");
  ok(/enqueueGnatMetadataSync\(/.test(gate), "un código nuevo debe volver a resolverse contra GNAT (cola existente)");
}
const BEGIN = "// ===== R24 vista-tabla: inicio =====", END = "// ===== R26 puerta de escritura: fin =====";
const region = app.slice(app.indexOf(BEGIN), app.indexOf(END));
ok(region.length > 100, "faltan los marcadores R24 inicio / R26 fin en app.js");
for (const [rx, why] of [
  [/\.setValue\(|\.updateData\(|\.updateOrAddData\(|\.updateRow\(|\.addRow\(|\.addData\(|\.deleteRow\(|\.update\(\{/, "un método de Tabulator escribe datos por su cuenta"],
  [/clipboardPaste/, "opciones de pegado (R26b)"],
  [/clipboard\s*:\s*(true|"paste"|"table")/, "el portapapeles debe seguir en \"copy\""],
  [/selectableRangeClearCells\s*:\s*true/, "borrar por rango (R26b)"],
  [/selectableRangeFill\s*:\s*true/, "relleno por rango (R26b)"]
]) ok(!rx.test(region), `puerta única: ${why}`);
ok(/clipboard\s*:\s*"copy"/.test(region), "el portapapeles de la vista debe ser clipboard: \"copy\"");
ok(/selectableRangeClearCells\s*:\s*false/.test(region) && /selectableRangeFill\s*:\s*false/.test(region), "clearCells y fill de Tabulator deben seguir apagados");
ok(/cellEdited/.test(region) && /restoreOldValue\(\)/.test(region), "cellEdited debe pasar por la puerta y restaurar la celda rechazada");
ok(!/Solo lectura|solo lectura/.test(app), "app.js todavía dice «solo lectura»");
// Los escritores dueños los comparten el mapa y la tabla: una regla, un dueño.
for (const w of ["writeZone", "writeSupervisor", "writeStatus"]) {
  ok(new RegExp(`function ${w}\\(`).test(app), `falta el escritor dueño ${w}`);
  ok((app.match(new RegExp(`\\b${w}\\b`, "g")) || []).length >= 3, `${w} debe usarlo el mapa Y la puerta de la tabla`);
}
const bg = (() => { try { return fs.readFileSync(path.join(dir, "src", "background.js"), "utf8"); } catch { return fs.readFileSync(path.join(dir, "background.js"), "utf8"); } })();
ok(/"src\/table-edit-core\.js"/.test(bg) && bg.indexOf("src/table-edit-core.js") < bg.indexOf("src/app.js"), "background.js debe inyectar table-edit-core.js antes de app.js");

// --- 2. vm: el núcleo con la política y reconcile reales -----------------------------------------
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
const mkDeps = (rows) => ({
  rowOf: (k) => rows[k] || null,
  catalogs: () => catalogs,
  normalizeCode: (raw) => { const c = String(raw).trim().toUpperCase(); return /^\d+$/.test(c) ? "F" + c : c; },
  points: () => Object.entries(rows).filter(([k]) => k.startsWith("p")).map(([k, r]) => ({ id: k, code: r.codigo, tipo: r.tipo })),
  describe: (k) => `«${rows[k].codigo}» (fila ${k})`,
  currentValue: (k, field) => rows[k]?.[field] ?? ""
});
const rows = () => ({
  p0: { idx: 0, kind: "punto", tipo: "PUNTO", codigo: "F100", numero: 1, rolPT: "", bloqueId: "", supervisorId: "default", estadoEjec: "pendiente", colorPersonalizado: "", codigoTerreno: "" },
  p1: { idx: 1, kind: "punto", tipo: "PUNTO", codigo: "F200", numero: 2, rolPT: "", bloqueId: "F", supervisorId: "cc", estadoEjec: "pendiente", colorPersonalizado: "", codigoTerreno: "" },
  p2: { idx: 2, kind: "apertura", tipo: "APERTURA", codigo: "F200", numero: 3, rolPT: "", bloqueId: "", supervisorId: "default", estadoEjec: "pendiente", colorPersonalizado: "", codigoTerreno: "" },
  p3: { idx: 3, kind: "punto", tipo: "PUNTO", codigo: "F300", numero: 4, rolPT: "R7", bloqueId: "", supervisorId: "default", estadoEjec: "pendiente", colorPersonalizado: "", codigoTerreno: "" },
  n9: { kind: "red", idx: -1 }
});
const run = (changes) => TE.plan(changes, mkDeps(rows()));
const one = (key, field, value) => { const r = run([{ key, field, value }]); return { a: r.accepted[0], s: r.skipped[0] }; };

if (TE) {
  // bloqueados por la política
  for (const f of ["equipo", "dist", "coci", "geometry", "syncStatus", "gnatMeta", "sseeCode", "proteccionTipo", "tipoEquipo", "eptTipo"]) {
    const r = one("p0", f, "x");
    ok(!r.a && r.s && r.s.reason.length > 10, `el campo bloqueado ${f} debe omitirse con motivo: ${JSON.stringify(r)}`);
  }
  ok(/GNAT/.test(one("p0", "equipo", "x").s.reason), "el motivo de un campo de GNAT debe decir de dónde viene");
  ok(/coordenada nunca se escribe a mano/i.test(one("p0", "geometry", [1, 2]).s.reason), "la coordenada nunca se escribe a mano");
  ok(one("n9", "numero", "5").s?.reason.includes("red de GNAT"), "un poste de la red no se edita");
  ok(one("p9", "numero", "5").s?.reason === "la fila ya no existe", "una fila inexistente se omite");
  // columnSpecs: sólo las editables llevan editor; las demás, candado y motivo
  const specs = TE.columnSpecs(["check", "numero", "codigo", "zona", "sup", "estado", "equipo", "dist", "coci"], () => catalogs);
  ok(!("check" in specs), "la casilla del cajón no es columna de la vista");
  ok(["numero", "codigo", "zona", "sup", "estado"].every((c) => specs[c].editable && specs[c].editor), "numero/codigo/zona/sup/estado deben ser editables");
  ok(["equipo", "dist", "coci"].every((c) => specs[c].locked && specs[c].reason && !specs[c].editor), "equipo/dist/coci deben ir bloqueadas con motivo y sin editor");
  ok(specs.zona.editor === "list" && specs.zona.editorParams().values.length === 3, "zona edita con lista del catálogo (+ «sin zona»)");
  // número
  ok(one("p0", "numero", "12").a?.value === 12, "numero entero válido");
  ok(one("p0", "numero", "").a?.value === "", "numero vacío válido");
  for (const bad of ["-3", "1.5", "abc", "1e3"]) ok(Boolean(one("p0", "numero", bad).s), `numero «${bad}» debe rechazarse`);
  ok(/Rol PT/.test(one("p3", "numero", "9").s?.reason || ""), "si la columna N° muestra el Rol PT, editar numero se rechaza con motivo");
  // color
  ok(one("p0", "colorPersonalizado", "#abc").a?.value === "#AABBCC", "color #RGB se normaliza");
  ok(one("p0", "colorPersonalizado", "#00c853").a?.value === "#00C853", "color #RRGGBB");
  ok(one("p1", "colorPersonalizado", "").s?.reason === "sin cambio", "color vacío sobre vacío = sin cambio");
  for (const bad of ["rojo", "#12", "#GGGGGG", "00C853"]) ok(Boolean(one("p0", "colorPersonalizado", bad).s), `color «${bad}» debe rechazarse`);
  // catálogo
  ok(one("p0", "zona", "t").a?.value === "T", "zona por id sin importar mayúsculas");
  ok(one("p0", "zona", " trabajo   NOCTURNO ").a?.value === "T", "zona por nombre sin mayúsculas ni espacios");
  ok(one("p0", "sup", "cesar caceres").a?.value === "cc", "supervisor por nombre sin tildes");
  ok(one("p0", "sup", "CC").a?.value === "cc", "supervisor por iniciales");
  ok(one("p0", "estado", "EJECUTADO").a?.value === "ejecutado", "estado por nombre");
  const unk = one("p0", "zona", "Inventada");
  ok(!unk.a && /no existe en el cat/.test(unk.s?.reason || ""), "zona desconocida se omite con motivo (no se crea)");
  ok(Boolean(one("p0", "sup", "").s) && Boolean(one("p0", "estado", "").s), "supervisor y estado no pueden quedar vacíos");
  ok(one("p1", "zona", "").a?.value === "", "zona vacía quita la zona");
  // código: normaliza, único entre postes, no entre aparatos
  ok(one("p0", "codigo", "555").a?.value === "F555", "el código se normaliza con el prefijo F");
  const dup = one("p0", "codigo", "f200");
  ok(!dup.a && dup.s && dup.s.reason.includes("«F200» (fila p1)") && dup.s.reason.includes("«F100» (fila p0)"), "un choque de código con otro POSTE se rechaza nombrando a las dos filas: " + JSON.stringify(dup.s));
  ok(Boolean(one("p2", "codigo", "F100").a) && Boolean(one("p2", "codigo", "F300").a), "un aparato de apertura puede compartir el código de un poste");
  ok(Boolean(one("p0", "codigo", "  ").s), "código vacío se rechaza");
  // dos cambios del mismo lote al mismo código: el segundo choca con el primero
  const both = run([{ key: "p0", field: "codigo", value: "F900" }, { key: "p3", field: "codigo", value: "f900" }]);
  ok(both.accepted.length === 1 && both.skipped.length === 1, "dos filas al mismo código en un lote: una se acepta y la otra se rechaza");
  // el lote mezcla aceptados y omitidos sin perder los motivos
  const mix = run([{ key: "p0", field: "numero", value: "4" }, { key: "p0", field: "dist", value: "9" }, { key: "p0", field: "zona", value: "zzz" }]);
  ok(mix.accepted.length === 1 && mix.skipped.length === 2 && mix.skipped.every((s) => s.key === "p0" && s.field && s.reason), "el plan devuelve aceptados y omitidos {key, field, reason}");
}

// --- 3. vm: la puerta real de app.js (un lote, un deshacer) ----------------------------------------
const NAMES = ["tableEditDeps", "applyTableEdits"];
const srcs = NAMES.map(extractFn);
ok(srcs.every(Boolean), "app.js debe definir tableEditDeps y applyTableEdits");
if (TE && srcs.every(Boolean)) {
  const calls = { undo: [], begin: [], commit: [], toast: [], enqueue: [], marks: 0, refresh: 0 };
  class F {
    constructor(o) { this.o = { ...o }; }
    get(k) { return this.o[k]; }
    set(k, v) { this.o[k] = v; }
  }
  const points = [
    new F({ tipo: "PUNTO", codigo: "F100", numero: 1, supervisorId: "default", estadoEjec: "pendiente" }),
    new F({ tipo: "PUNTO", codigo: "F200", numero: 2, supervisorId: "cc", estadoEjec: "pendiente", bloques: ["F"], bloqueId: "F" }),
    new F({ tipo: "APERTURA", codigo: "F200", numero: 3, supervisorId: "default", estadoEjec: "pendiente" })
  ];
  Object.assign(ctx, {
    __calls: calls, __points: points,
    TV: { pointKey: (i) => `p${i}` },
    state: { points, multiSupervisorEnabled: false, zones: new Map(catalogs.zones.map((z) => [z.id, z])), supervisors: new Map(catalogs.supervisors.map((s) => [s.id, s])), statuses: new Map(catalogs.statuses.map((s) => [s.id, s])) }
  });
  vm.runInContext(`
    const TE = window.__C_TABLE_EDIT, HIST = window.__C_HISTORY;
    let styleCache = null;
    const getPointCode = (f) => String(f.get("codigo") || "");
    const buildCandidateSearchQueries = (raw) => { const c = String(raw).trim().toUpperCase(); return /^\\d+$/.test(c) ? ["F" + c, c] : [c]; };
    const tvCatalogs = () => ({ zones: [...state.zones.values()], supervisors: [...state.supervisors.values()], statuses: [...state.statuses.values()] });
    const pushUndoSnapshot = (l) => __calls.undo.push(l);
    const beginHistory = (feats, fields) => { __calls.begin.push({ n: feats.length, fields }); return { commit: (m) => __calls.commit.push(m) }; };
    const markDirty = () => { __calls.marks++; }; const refreshAll = () => { __calls.refresh++; };
    const enqueueGnatMetadataSync = (l, force) => __calls.enqueue.push({ n: l.length, force });
    function writeZone(f, z, add) { f.set("bloqueId", z); f.set("bloques", z ? (add ? [z] : [z]) : []); }
    function writeSupervisor(f, s) { if (s !== "default") state.multiSupervisorEnabled = true; f.set("supervisorId", s); }
    function writeStatus(f, s) { f.set("estadoEjec", s); }
    const TE_WRITERS = { numero: (f, v) => f.set("numero", v), codigo: (f, v) => f.set("codigo", v), codigoTerreno: (f, v) => f.set("codigoTerreno", v), colorPersonalizado: (f, v) => f.set("colorPersonalizado", v), bloqueId: (f, v) => writeZone(f, v, false), supervisorId: writeSupervisor, estadoEjec: writeStatus };
    const TE_HISTORY_FIELDS = { bloqueId: ["bloqueId", "bloques"] };
    ${srcs.join("\n")}
    window.__gate = applyTableEdits;
  `, ctx, { filename: "gate-vm.js" });
  const gateFn = ctx.__gate;
  const reset = () => { for (const k of ["undo", "begin", "commit", "toast", "enqueue"]) calls[k].length = 0; calls.marks = 0; calls.refresh = 0; };

  reset();
  const res = gateFn([
    { key: "p0", field: "numero", value: "7" }, { key: "p0", field: "zona", value: "trabajo nocturno" },
    { key: "p1", field: "sup", value: "default" }, { key: "p1", field: "estado", value: "ejecutado" },
    { key: "p2", field: "equipo", value: "X" }, { key: "p1", field: "zona", value: "Nueva" }
  ]);
  ok(res.applied.length === 4 && res.skipped.length === 2, `4 aplicados y 2 omitidos: ${JSON.stringify(res)}`);
  ok(calls.undo.length === 1 && calls.begin.length === 1 && calls.commit.length === 1, `UN paso de deshacer y UN lote por llamada: ${JSON.stringify({ u: calls.undo.length, b: calls.begin.length, c: calls.commit.length })}`);
  ok(calls.begin[0].n === 2 && ["numero", "bloqueId", "bloques", "supervisorId", "estadoEjec"].every((f) => calls.begin[0].fields.includes(f)), "el lote cubre los puntos y campos escritos: " + JSON.stringify(calls.begin[0]));
  ok(calls.commit[0].origin === "user" && /^tabla-/.test(calls.commit[0].batchId), "el lote es del usuario y lleva su batchId");
  ok(points[0].get("numero") === 7 && points[0].get("bloqueId") === "T" && points[1].get("supervisorId") === "default" && points[1].get("estadoEjec") === "ejecutado", "los valores se escribieron con los escritores dueños");
  ok(points[1].get("bloqueId") === "F", "la zona desconocida omitida no tocó el punto");
  ok(calls.enqueue.length === 0, "sin cambio de código no se vuelve a resolver contra GNAT");

  reset();
  const none = gateFn([{ key: "p0", field: "dist", value: "1" }, { key: "p0", field: "zona", value: "inexistente" }]);
  ok(none.applied.length === 0 && none.skipped.length === 2, "todo rechazado: nada aplicado");
  ok(calls.undo.length === 0 && calls.begin.length === 0 && calls.marks === 0, "todo rechazado: ni deshacer, ni historial, ni cambios");

  reset();
  const dupRes = gateFn([{ key: "p0", field: "codigo", value: "F200" }]);
  ok(dupRes.applied.length === 0 && /F200/.test(dupRes.skipped[0]?.reason || "") && points[0].get("codigo") === "F100", "código duplicado de un poste: rechazado y el dato no cambia");
  ok(calls.undo.length === 0, "código rechazado: no deja paso de deshacer");
  reset();
  const okRes = gateFn([{ key: "p0", field: "codigo", value: "777" }]);
  ok(okRes.applied.length === 1 && points[0].get("codigo") === "F777", "código nuevo: normalizado con F y aplicado");
  ok(calls.begin[0].fields.includes("codigo") && calls.enqueue.length === 1 && calls.enqueue[0].force === true, "código nuevo: historial (lleva la observación automática de history-core) y re-resolución en segundo plano");
  reset();
  ok(gateFn([{ key: "p2", field: "codigo", value: "F777" }]).applied.length === 1 && points[2].get("codigo") === "F777", "un aparato comparte el código de un poste");
}

console.log(JSON.stringify({ modulo: "table-edit", checks: fail.length === 0 ? "ok" : "fail", fail }, null, 2));
process.exit(fail.length === 0 ? 0 : 1);
