// Chequeo de review-core (R26 S5/S6): partes puras de la marca de procedencia, la lista «Por revisar»,
// el lote por umbral y el filtro del historial. Carga los scripts clásicos en un vm.
import { readFileSync } from "node:fs";
import vm from "node:vm";

const fail = [];
const ok = (cond, msg) => { if (!cond) fail.push(msg); };
const finish = () => {
  console.log(JSON.stringify({ modulo: "review", checks: fail.length === 0 ? "ok" : "fail", fail }, null, 2));
  process.exit(fail.length === 0 ? 0 : 1);
};
const read = (p) => {
  try { return readFileSync(new URL(p, import.meta.url), "utf8"); }
  catch (error) { fail.push("no se pudo leer " + p + ": " + error.code); finish(); }
};
const ctx = vm.createContext({ console });
ctx.window = ctx;
ctx.globalThis = ctx;
for (const p of ["../../src/history-core.js", "../../src/review-core.js"]) {
  try { vm.runInContext(read(p), ctx, { filename: p }); } catch (error) { fail.push("la carga de " + p + " tiró: " + error.message); finish(); }
}
const R = ctx.__C_REVIEW;
const H = ctx.__C_HISTORY;
ok(Boolean(R), "review-core.js no dejó window.__C_REVIEW");
if (!R) finish();

const pad = (n) => String(n).padStart(2, "0");
const localDMY = (iso) => { const d = new Date(iso); return pad(d.getDate()) + "-" + pad(d.getMonth() + 1) + "-" + d.getFullYear() + " " + pad(d.getHours()) + ":" + pad(d.getMinutes()); };

// --- marca de procedencia ---
const at = "2026-12-04T15:30:00.000Z";
const mu = R.provenanceMark({ origin: "user", at });
ok(mu && mu.letter === "U" && mu.title === "Editado por usuario · " + localDMY(at), "marca de usuario: " + JSON.stringify(mu));
const mg = R.provenanceMark({ origin: "gnat", at });
ok(mg && mg.letter === "G" && mg.title === "Viene de GNAT · " + localDMY(at), "marca de GNAT: " + JSON.stringify(mg));
const mi = R.provenanceMark({ origin: "import", at });
ok(mi && mi.letter === "I" && mi.title === "Importado · " + localDMY(at), "marca de importado: " + JSON.stringify(mi));
ok(R.provenanceMark(undefined) === null && R.provenanceMark({}) === null && R.provenanceMark({ origin: "nadie", at }) === null, "sin procedencia válida no hay marca");
ok(R.provenanceMark({ origin: "user", at: "basura" }).title === "Editado por usuario", "fecha inválida: el tooltip no inventa una fecha");

// --- lista «Por revisar» ---
const pts = [
  { idx: 0, id: "a", code: "F1", discrepancy: { kind: "coordenada", distance: 14.2 }, fieldDiscrepancies: [] },
  { idx: 1, id: "b", code: "F2", discrepancy: null, fieldDiscrepancies: [{ field: "tipoEquipo", current: "Mío", gnat: "GNAT" }] },
  { idx: 2, id: "c", code: "F3", discrepancy: { kind: "coordenada", distance: 2.5 }, fieldDiscrepancies: [{ field: "sseeCode", current: "A", gnat: "B" }] },
  { idx: 3, id: "d", code: "F4", discrepancy: null, fieldDiscrepancies: [] },
  { idx: 4, id: "e", code: "F5" },
  { idx: 5, id: "f", code: "F6", discrepancy: { kind: "coordenada", distance: NaN }, fieldDiscrepancies: [] }
];
const rows = R.discrepancyRows(pts);
ok(rows.length === 4, "4 discrepancias (2 de coordenada + 2 de campo; sin distancia válida no cuenta): " + rows.length);
ok(rows[0].kind === "coordenada" && rows[0].code === "F1" && rows[0].distance === 14.2, "la coordenada más lejos va primero: " + JSON.stringify(rows[0]));
const rc = rows.find((r) => r.code === "F3" && r.kind === "coordenada");
ok(rc && rc.text === "Coordenada: a 2,5 m de GNAT", "texto de coordenada: " + JSON.stringify(rc));
const rf = rows.find((r) => r.field === "tipoEquipo");
ok(rf && rf.kind === "campo" && /Tipo de equipo/.test(rf.text) && /mío «Mío»/.test(rf.text) && /GNAT «GNAT»/.test(rf.text), "texto de campo: " + JSON.stringify(rf));
ok(new Set(rows.map((r) => r.rowKey)).size === rows.length, "cada fila tiene llave única");
ok(R.discrepancyRows([]).length === 0 && R.discrepancyRows(null).length === 0, "sin puntos no hay filas");
ok(R.formatDistance(14.2) === "14 m" && R.formatDistance(2.5) === "2,5 m" && R.formatDistance(0.04) === "0,0 m", "formato de distancia: " + [R.formatDistance(14.2), R.formatDistance(2.5)].join(" / "));

// --- lote por umbral ---
ok(R.batchByThreshold(rows, 3).length === 1 && R.batchByThreshold(rows, 3)[0].code === "F3", "umbral 3 m: sólo F3 (2,5 m); las de campo no entran");
ok(R.batchByThreshold(rows, 2.5).length === 0, "«menos de» es estricto: 2,5 m no entra con X = 2,5");
ok(R.batchByThreshold(rows, 15).length === 2, "umbral 15 m: las dos de coordenada");
ok(R.batchByThreshold(rows, 0).length === 0 && R.batchByThreshold(rows, NaN).length === 0 && R.batchByThreshold(rows, -1).length === 0, "umbral inválido: nada");
ok(R.parseThreshold("3") === 3 && R.parseThreshold(" 2,5 ") === 2.5 && R.parseThreshold("") === null && R.parseThreshold("abc") === null && R.parseThreshold("-4") === null && R.parseThreshold("0") === null, "parseThreshold");

// --- fechas DD-MM-AAAA ---
const d1 = R.parseDMY("04-12-2026");
ok(d1 === new Date(2026, 11, 4).getTime(), "parseDMY 04-12-2026 = medianoche local");
ok(R.parseDMY("31-02-2026") === null && R.parseDMY("2026-12-04") === null && R.parseDMY("4-12-2026") === null && R.parseDMY("") === null, "parseDMY rechaza fechas imposibles y otros formatos");
const b = R.dateBounds("04-12-2026", "05-12-2026");
ok(b.fromMs === new Date(2026, 11, 4).getTime() && b.toMs === new Date(2026, 11, 6).getTime() && !b.error, "dateBounds: «hasta» es inclusivo (hasta el fin del día): " + JSON.stringify(b));
ok(R.dateBounds("", "").error === undefined && R.dateBounds("", "").fromMs === null && R.dateBounds("", "").toMs === null, "sin fechas no hay límites");
ok(/DD-MM-AAAA/.test(R.dateBounds("xx", "").error || ""), "fecha mal escrita: error que dice el formato");
ok(/anterior|antes/.test(R.dateBounds("05-12-2026", "04-12-2026").error || ""), "desde posterior a hasta: error");

// --- filtro del historial ---
const e = (o) => H.makeEntry({ pointId: "a", pointCode: "F1", field: "codigo", before: "x", after: "y", origin: "user", action: "t", at: "2026-12-04T15:00:00.000Z", ...o });
const entries = [e({}), e({ field: "numero", origin: "gnat" }), e({ pointId: "b", at: "2026-12-10T10:00:00.000Z" }), e({ origin: "import", at: "2026-11-01T10:00:00.000Z" })];
const m = (f) => entries.filter((x) => R.historyMatches(x, f)).length;
ok(m({}) === 4 && m(null) === 4, "sin filtro entran todas");
ok(m({ field: "codigo" }) === 3 && m({ field: "numero" }) === 1, "filtra por campo");
ok(m({ origin: "gnat" }) === 1 && m({ origin: "import" }) === 1, "filtra por origen");
ok(m({ pointId: "b" }) === 1 && m({ pointId: "a", field: "codigo" }) === 2, "filtra por punto y combina con campo");
const lo = new Date(2026, 11, 1).getTime(), hi = new Date(2026, 11, 8).getTime();
ok(m({ fromMs: lo, toMs: hi }) === 2, "rango de fechas [desde, hasta): " + m({ fromMs: lo, toMs: hi }));
ok(m({ fromMs: lo }) === 3 && m({ toMs: lo }) === 1, "rango abierto de un lado");
ok(R.historyMatches({ ...entries[0], at: "basura" }, { fromMs: lo }) === false, "entrada con fecha inválida no cae en un rango");

// --- motivo editable: un solo escritor puro en history-core ---
ok(typeof H.withReason === "function", "history-core exporta withReason");
if (typeof H.withReason === "function") {
  const w = H.withReason(entries[0], "  Corrección de terreno  ");
  ok(w.reason === "Corrección de terreno" && w.id === entries[0].id && entries[0].reason === "", "withReason recorta, conserva el id y no muta la entrada original");
  ok(H.withReason(entries[0], "x".repeat(500)).reason.length === 300, "withReason limita el motivo a 300 caracteres");
  ok(H.withReason(entries[0], null).reason === "", "withReason(null) deja el motivo vacío");
}

// --- formato de valores y lote ---
ok(R.formatValue("") === "—" && R.formatValue(null) === "—" && R.formatValue("A") === "A" && R.formatValue(true) === "sí" && R.formatValue(["D", "T"]) === "D, T", "formatValue básicos");
ok(R.formatValue([-72 - 0.5, -41 - 0.25]) === [-41, 25000].join(".") + ", " + [-72, 50000].join("."), "formatValue de coordenada [lon,lat] muestra lat, lon: " + R.formatValue([-72 - 0.5, -41 - 0.25]));
ok(R.batchLabel("tabla-20261204120000000-ab12c") === "tabla …2c" || /^tabla …/.test(R.batchLabel("tabla-20261204120000000-ab12c")), "batchLabel muestra la clase del lote");
ok(R.batchLabel("") === "" && R.batchLabel(undefined) === "", "batchLabel vacío");

// --- Info ---
const I = vm.createContext({ console }); I.window = I;
vm.runInContext(read("../../src/info-core.js"), I);
const line = I.__C_INFO_CORE.describeReview ? I.__C_INFO_CORE.describeReview(3) : null;
ok(line && /Por revisar/.test(line.label) && /3/.test(line.value) && !/\d/.test(I.__C_INFO_CORE.describeReview("?").value), "describeReview: label «Por revisar», cantidad, sin inventar");

finish();
