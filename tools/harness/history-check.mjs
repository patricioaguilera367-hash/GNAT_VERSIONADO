// Chequeo de history: carga los scripts clásicos en un vm (como table-core-check) y prueba por interfaz pública.
import { readFileSync } from "node:fs";
import vm from "node:vm";

const fail = [];
const ok = (cond, msg) => { if (!cond) fail.push(msg); };
const finish = () => {
  console.log(JSON.stringify({ modulo: "history", checks: fail.length === 0 ? "ok" : "fail", fail }, null, 2));
  process.exit(fail.length === 0 ? 0 : 1);
};
const read = (p) => {
  try {
    return readFileSync(new URL(p, import.meta.url), "utf8");
  } catch (error) {
    fail.push("no se pudo leer " + p + ": " + error.code);
    finish();
  }
};
const ctx = vm.createContext({ console });
ctx.window = ctx;
ctx.globalThis = ctx;
for (const p of ["../../src/history-core.js"]) {
  try { vm.runInContext(read(p), ctx, { filename: p }); } catch (error) { fail.push("la carga de " + p + " tiró: " + error.message); finish(); }
}

const H = ctx.__C_HISTORY;
ok(Boolean(H), "history-core.js no dejó window.__C_HISTORY");
if (!H) finish();

const pad = (n) => String(n).padStart(2, "0");
const local = (iso) => { const d = new Date(iso); return pad(d.getDate()) + "-" + pad(d.getMonth() + 1) + "-" + d.getFullYear() + " " + pad(d.getHours()) + ":" + pad(d.getMinutes()); };

// formatDate: DD-MM-AAAA HH:MM en hora local desde ISO UTC.
for (const iso of ["2026-01-05T03:07:00.000Z", "2026-12-03T15:45:30.000Z", "2026-12-31T23:59:00.000Z", "2026-03-01T00:00:00.000Z"]) {
  const out = H.formatDate(iso);
  ok(/^[0-9]{2}-[0-9]{2}-[0-9]{4} [0-9]{2}:[0-9]{2}$/.test(out), "formato DD-MM-AAAA HH:MM: " + out);
  ok(out === local(iso), "formatDate(" + iso + ") = " + out + ", se esperaba hora local " + local(iso));
}
ok(H.formatDate("") === "" && H.formatDate("no es fecha") === "" && H.formatDate(null) === "", "fecha inválida -> cadena vacía, no 'NaN'");

// makeEntry
const at = new Date("2026-12-03T15:45:30.000Z");
const e = H.makeEntry({ pointId: "p1", pointCode: "FZ0001", field: "numero", before: "1", after: "2", origin: "user", action: "edit", batchId: "b1", at });
ok(e.at === "2026-12-03T15:45:30.000Z", "at debe guardarse en ISO UTC: " + e.at);
ok(e.pointId === "p1" && e.pointCode === "FZ0001" && e.field === "numero" && e.before === "1" && e.after === "2" && e.origin === "user" && e.action === "edit" && e.batchId === "b1", "campos de la entrada: " + JSON.stringify(e));
ok(e.reason === "" && e.auto === false, "motivo vacío editable y no automática por defecto");
ok(typeof e.id === "string" && e.id.length > 0, "la entrada necesita id");
const e2 = H.makeEntry({ pointId: "p1", field: "numero", before: "1", after: "2", origin: "gnat", action: "sync", batchId: "b1", at, reason: "corregido en terreno" });
ok(e2.reason === "corregido en terreno" && e2.id !== e.id, "motivo se conserva e ids distintos");
let threw = false;
try { H.makeEntry({ pointId: "p1", field: "numero", before: 1, after: 2, origin: "marciano", action: "edit", batchId: "b", at }); } catch (_) { threw = true; }
ok(threw, "un origen fuera de user/gnat/import/app debe rechazarse");
threw = false;
try { H.makeEntry({ pointId: "p1", before: 1, after: 2, origin: "user", action: "edit", batchId: "b", at }); } catch (_) { threw = true; }
ok(threw, "una entrada sin campo debe rechazarse");

// batchId: un pegado = un lote
const b1 = H.batchId({ kind: "paste", at, nonce: "ab12" });
ok(typeof b1 === "string" && b1.startsWith("paste-") && b1.includes("ab12"), "batchId de pegado: " + b1);
ok(H.batchId({ kind: "paste", at, nonce: "ab12" }) === b1, "mismo pegado (mismos datos) -> mismo lote");
ok(H.batchId({ kind: "paste", at, nonce: "cd34" }) !== b1, "otro pegado -> otro lote");
ok(H.batchId({ kind: "paste", at }) !== H.batchId({ kind: "paste", at }), "sin nonce se genera uno distinto cada vez");

// codeChangeObservation
const o = H.codeChangeObservation("FZ0001", "FZ0002");
ok(o && o.auto === true && o.text.includes("FZ0001") && o.text.includes("FZ0002"), "observación automática de cambio de código: " + JSON.stringify(o));
ok(H.codeChangeObservation("FZ0001", " fz0001 ") === null || H.codeChangeObservation("FZ0001", "FZ0001") === null, "sin cambio -> null");
ok(H.codeChangeObservation("FZ0001", "FZ0001") === null, "código igual -> null");
ok(H.codeChangeObservation("", "") === null, "ambos vacíos -> null");
const oNew = H.codeChangeObservation("", "FZ0005");
ok(oNew && oNew.auto === true && oNew.text.includes("FZ0005"), "código asignado por primera vez");
const oDel = H.codeChangeObservation("FZ0005", "");
ok(oDel && oDel.auto === true && oDel.text.includes("FZ0005"), "código quitado");

// diffToEntries
const meta = { pointId: "p1", pointCode: "FZ0001", origin: "user", action: "paste", batchId: "paste-1", at };
let ents = H.diffToEntries({ before: { numero: "1", observaciones: "a", codigo: "FZ0001" }, after: { numero: "2", observaciones: "a", codigo: "FZ0002" }, meta });
ok(ents.length === 2, "solo los campos que cambian: " + ents.map((x) => x.field).join());
ok(ents.every((x) => x.batchId === "paste-1" && x.at === "2026-12-03T15:45:30.000Z" && x.action === "paste"), "todas comparten lote y fecha");
const code = ents.find((x) => x.field === "codigo");
ok(code && code.before === "FZ0001" && code.after === "FZ0002" && code.observation && code.observation.auto === true, "el cambio de código lleva observación automática: " + JSON.stringify(code));
ok(!ents.find((x) => x.field === "numero").observation, "otros campos no llevan observación");
ents = H.diffToEntries({ before: { a: 1 }, after: { a: 1 }, meta });
ok(ents.length === 0, "sin cambios -> sin entradas");
ents = H.diffToEntries({ before: { bloques: ["z1"] }, after: { bloques: ["z1"] }, meta });
ok(ents.length === 0, "listas iguales (distinta referencia) no son cambio");
ents = H.diffToEntries({ before: { bloques: ["z1"] }, after: { bloques: ["z1", "z2"] }, meta });
ok(ents.length === 1 && ents[0].field === "bloques", "listas distintas sí");
ents = H.diffToEntries({ before: {}, after: { numero: "3" }, meta });
ok(ents.length === 1 && ents[0].before === "" , "campo que aparece: antes vacío");
ents = H.diffToEntries({ before: { a: 1, b: 2 }, after: { a: 9, b: 9 }, meta, fields: ["a"] });
ok(ents.length === 1 && ents[0].field === "a", "fields restringe el diff");
const pb = { ...meta };
const paste = [
  ...H.diffToEntries({ before: { numero: "1" }, after: { numero: "2" }, meta: { ...pb, pointId: "p1" } }),
  ...H.diffToEntries({ before: { numero: "5" }, after: { numero: "6" }, meta: { ...pb, pointId: "p2" } })
];
ok(new Set(paste.map((x) => x.batchId)).size === 1 && new Set(paste.map((x) => x.id)).size === 2, "un pegado sobre dos puntos = un lote, entradas con ids distintos");

finish();
