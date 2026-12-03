// R22 / T22d — Cableado de procedencia, regla única de sincronización e historial en app.js.
//
//   node tools/harness/history-wiring-check.mjs [raíz-del-repo]
//
// exit 0 verde · exit 1 rojo · exit 2 no se pudo leer algo
// Estilo vm/estático: extrae funciones del app.js REAL (no las reimplementa) y las evalúa con
// módulos reales (field-policy, reconcile, history, catalogs) y un feature falso. Sin datos reales.
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";

const ROOT = path.resolve(process.argv[2] || ".");
let failures = 0;
const check = (name, ok, detail = "") => {
  if (!ok) { failures++; console.error(`ROJO: ${name}${detail ? ` — ${detail}` : ""}`); }
  else console.log(`ok   ${name}`);
};
const read = (rel) => { try { return fs.readFileSync(path.join(ROOT, rel), "utf8"); } catch { return null; } };
const guard = async (name, fn) => {
  try { await fn(); } catch (e) { check(name, false, `lanzó ${e && e.message}`); }
};

const app = read("src/app.js");
const bg = read("src/background.js");
const infoSrc = read("src/info-core.js");
if (app == null || bg == null || infoSrc == null) { console.error("no se pudo leer src/"); process.exit(2); }

// --- extracción de funciones del fuente real --------------------------------------------------
const balanced = (source, start, open, close) => {
  let depth = 0;
  for (let i = start; i < source.length; i++) {
    if (source[i] === open) depth++;
    else if (source[i] === close && --depth === 0) return i;
  }
  return -1;
};
// Devuelve el texto completo `function name(...) {...}` (con `async` si lo lleva) o null.
const extractFn = (name) => {
  const anchor = app.indexOf(`function ${name}(`);
  if (anchor < 0) return null;
  const parenOpen = app.indexOf("(", anchor);
  const parenClose = balanced(app, parenOpen, "(", ")");
  if (parenClose < 0) return null;
  const braceOpen = app.indexOf("{", parenClose);
  const braceClose = balanced(app, braceOpen, "{", "}");
  if (braceClose < 0) return null;
  const from = app.slice(Math.max(0, anchor - 6), anchor) === "async " ? anchor - 6 : anchor;
  return app.slice(from, braceClose + 1);
};
const bodyOf = (name) => extractFn(name) || "";
const FIELD_SET = /\.set\("(tipoEquipo|sseeCode|proteccionTipo|eptTipo)"/;

// --- 1. carga de los módulos y esquema de la base --------------------------------------------
const order = (n) => bg.indexOf(`"src/${n}.js"`);
for (const n of ["field-policy-core", "reconcile-core", "history-core"]) {
  check(`background.js carga ${n}.js antes de app.js`, order(n) > 0 && order(n) < order("app"), String(order(n)));
}
check("reconcile-core.js se carga después de catalogs.js (usa su haversine)", order("reconcile-core") > order("catalogs"));
check("history-core.js se carga antes de backup-core.js (describeLastBackup lo usa)", order("history-core") > 0 && order("history-core") < order("backup-core"));
check("app.js no lee los módulos desde el iframe (w.__C_*)", !/(^|[^A-Za-z0-9_$])w\.__C_/.test(app));
check("DB_VERSION es 4", /const DB_VERSION = 4;/.test(app));
check("onupgradeneeded crea gnat_history con keyPath id", /createObjectStore\("gnat_history",\s*\{\s*keyPath:\s*"id"\s*\}\)/.test(app));
check("COORD_MATCH_METERS (150 m) ya no existe: manda reconcile-core", !app.includes("COORD_MATCH_METERS"));

// --- 2. una sola regla en todas las rutas de sincronización ------------------------------------
const syncCore = bodyOf("reconcilePointWithGnat");
const upsert = bodyOf("upsertPointOnMap");
const discovery = bodyOf("runMtNetworkDiscovery");
check("existe reconcilePointWithGnat (la lógica de sincronización de un punto)", syncCore.length > 0);
check("la sincronización de un punto usa reconcileField y applyGnatCoordinate", /reconcileField\(/.test(syncCore) && /applyGnatCoordinate\(/.test(syncCore));
check("la sincronización de un punto no escribe campos reconciliables ni geometría a mano", syncCore.length > 0 && !FIELD_SET.test(syncCore) && !/\.setGeometry\(/.test(syncCore));
check("upsertPointOnMap usa reconcileField y applyGnatCoordinate", /reconcileField\(/.test(upsert) && /applyGnatCoordinate\(/.test(upsert));
check("upsertPointOnMap solo escribe campos reconciliables al CREAR (no en la rama existente)", (() => {
  const branch = upsert.slice(upsert.indexOf("if (existing)"), upsert.indexOf("const nextNum"));
  return branch.length > 0 && !FIELD_SET.test(branch) && !/existing\.setGeometry\(/.test(branch);
})());
check("el descubrimiento de red usa reconcileField", discovery.length > 0 && /reconcileField\(/.test(discovery) && !FIELD_SET.test(discovery));
// Ninguna otra parte (fuera del modal de edición del usuario y del dueño de la regla) escribe esos campos.
{
  let rest = app;
  for (const name of ["openEditPointModal", "reconcileField"]) { const b = extractFn(name); if (b) rest = rest.replace(b, ""); }
  const left = [...rest.matchAll(new RegExp(FIELD_SET.source, "g"))].length;
  check("fuera del modal de edición y reconcileField nadie escribe tipoEquipo/sseeCode/proteccionTipo/eptTipo con .set", left === 0, `${left} escrituras`);
}
for (const k of ["fieldMeta", "coordConfirmed"]) {
  check(`serializeProjectPayload guarda ${k}`, /function serializeProjectPayload/.test(app) && bodyOf("serializeProjectPayload").includes(k));
}
check("al abrir un proyecto se restauran fieldMeta y coordConfirmed", /fieldMeta:\s*r\.fieldMeta/.test(app) && /coordConfirmed:\s*Boolean\(r\.coordConfirmed\)/.test(app));
check("las elecciones del usuario sobre la coordenada la marcan confirmada (coordConfirmed)", /coordConfirmed/.test(bodyOf("openEditPointModal")));

// --- 3. el historial se escribe en cada ruta pedida --------------------------------------------
for (const name of ["openEditPointModal", "assignZoneToIndices", "assignSupervisorToIndices", "assignStatusToIndices", "assignColorWithHistory", "openContextMenu", "syncSinglePointWithGnat"]) {
  check(`${name} registra historial (beginHistory)`, /beginHistory\(/.test(bodyOf(name)));
}

check("los selectores de color pasan por assignColorWithHistory (no llaman directo a assignCustomColorToIndices)", !app.includes("=> assignCustomColorToIndices("));

// --- 4. Info y respaldo ------------------------------------------------------------------------
check("info-core expone describeHistory", /describeHistory/.test(infoSrc));
check("la pantalla Info usa describeHistory", /describeHistory\(/.test(bodyOf("openInfoModal")));
check("«Historial de cambios» sale de info-core, no de app.js", !app.includes("Historial de cambios"));

// --- 5. comportamiento: funciones reales de app.js sobre un feature falso -----------------------
const NAMES = ["markFields", "stripSsee", "reconcileField", "applyGnatCoordinate", "setCoordinate", "lonLatOf", "snapPoint", "appendAutoObservation", "warnHistoryFailure", "dbPutHistory", "beginHistory", "noteFieldDiscrepancy"];
const sources = Object.fromEntries(NAMES.map((n) => [n, extractFn(n)]));
for (const n of NAMES) check(`app.js define ${n}`, sources[n] !== null);

if (NAMES.every((n) => sources[n] !== null)) await guard("comportamiento de las funciones reales", async () => {
  const ctx = vm.createContext({ console: { log() {}, warn() {}, error() {} } });
  ctx.window = ctx;
  for (const p of ["src/field-policy-core.js", "src/catalogs.js", "src/reconcile-core.js", "src/history-core.js"]) vm.runInContext(read(p), ctx, { filename: p });

  const toasts = [];
  const stored = [];
  ctx.__toasts = toasts;
  ctx.__stored = stored;
  ctx.__failPut = false;
  vm.runInContext(`
    const HIST = window.__C_HISTORY, RECON = window.__C_RECONCILE, FPOL = window.__C_FIELD_POLICY;
    const HIST_FIELDS = ["codigo", "numero", "sseeCode", "proteccionTipo", "tipoEquipo", "eptTipo", "tipo", "geometry", "observaciones"];
    let historyWarned = false;
    const showToast = (m, e) => __toasts.push({ m, e: Boolean(e) });
    const getPointCode = (f) => String(f.get("codigo") || "");
    const ol = { proj: { toLonLat: (c) => c, fromLonLat: (c) => c }, geom: { Point: class { constructor(c) { this.c = c; } getCoordinates() { return this.c; } } } };
    const map = { getView: () => ({ getProjection: () => "p" }) };
    const openDB = async () => ({
      transaction: () => {
        const tx = { objectStore: () => ({ put: (e) => __stored.push(e) }) };
        Promise.resolve().then(() => { if (__failPut) { tx.error = new Error("cuota"); tx.onerror(); } else tx.oncomplete(); });
        return tx;
      }
    });
    ${NAMES.map((n) => sources[n]).join("\n")}
    window.__t = { ol, markFields, reconcileField, applyGnatCoordinate, beginHistory, dbPutHistory, noteFieldDiscrepancy };
  `, ctx, { filename: "app.js (extracto)" });
  const T = ctx.__t;
  const fake = (props = {}, ll = null) => {
    const m = new Map(Object.entries(props));
    let geom = ll ? new T.ol.geom.Point(ll) : null;
    return { get: (k) => m.get(k), set: (k, v) => m.set(k, v), getGeometry: () => geom, setGeometry: (g) => { geom = g; } };
  };
  const P = [-72.0, -45.0];
  const north = (m) => [P[0], P[1] + m / 111195];

  // S3 por campo
  let f = fake({ proteccionTipo: "" });
  check("campo vacío: adopta GNAT y registra origen gnat con fecha", T.reconcileField(f, "proteccionTipo", "RC", "gnat") === null && f.get("proteccionTipo") === "RC" && f.get("fieldMeta").proteccionTipo.origin === "gnat" && !Number.isNaN(Date.parse(f.get("fieldMeta").proteccionTipo.at)));
  f = fake({ proteccionTipo: "DBC", fieldMeta: { proteccionTipo: { origin: "user", at: "2026-01-01T00:00:00.000Z" } } });
  let d = T.reconcileField(f, "proteccionTipo", "RC", "gnat");
  check("el usuario lo editó y GNAT difiere: manda el usuario y devuelve la discrepancia", f.get("proteccionTipo") === "DBC" && d && d.field === "proteccionTipo" && d.current === "DBC" && d.gnat === "RC", JSON.stringify(d));
  f = fake({ proteccionTipo: "DBC", fieldMeta: { proteccionTipo: { origin: "gnat", at: "2026-01-01T00:00:00.000Z" } } });
  d = T.reconcileField(f, "proteccionTipo", "RC", "gnat");
  check("el valor vino de GNAT y GNAT cambia: se actualiza", d === null && f.get("proteccionTipo") === "RC");
  f = fake({ proteccionTipo: "DBC" });
  d = T.reconcileField(f, "proteccionTipo", "RC", "gnat");
  check("sin registro de origen se trata como del usuario (nunca se pisa)", f.get("proteccionTipo") === "DBC" && d !== null);
  f = fake({ sseeCode: "SSEE F123", fieldMeta: { sseeCode: { origin: "user", at: "2026-01-01T00:00:00.000Z" } } });
  check("«SSEE F123» y «F123» son el mismo valor: sin discrepancia", T.reconcileField(f, "sseeCode", "F123", "gnat") === null && f.get("sseeCode") === "SSEE F123");
  f = fake({ tipoEquipo: "X", fieldMeta: { tipoEquipo: { origin: "gnat", at: "2026-01-01T00:00:00.000Z" } } });
  check("una carga (importado) distinta nunca pisa ni genera discrepancia: solo llena vacíos", T.reconcileField(f, "tipoEquipo", "Y", "import") === null && f.get("tipoEquipo") === "X");
  f = fake({});
  T.reconcileField(f, "tipoEquipo", "Y", "import");
  check("una carga llena un vacío y marca origen import", f.get("tipoEquipo") === "Y" && f.get("fieldMeta").tipoEquipo.origin === "import");
  let threw = false;
  try { T.reconcileField(fake({}), "codigoTerreno", "A1", "gnat"); } catch { threw = true; }
  check("reconcileField rechaza un campo que la política no declara de regla «field»", threw);

  // S2 coordenadas
  f = fake({}, P);
  let c = T.applyGnatCoordinate(f, north(0.5));
  check("coordenada a <= 1 m: se adopta la de GNAT (y se marca origen gnat)", c.action === "adopt-gnat" && Math.abs(f.getGeometry().getCoordinates()[1] - north(0.5)[1]) < 1e-12 && f.get("fieldMeta").geometry.origin === "gnat");
  f = fake({}, P);
  c = T.applyGnatCoordinate(f, north(14));
  check("coordenada a > 1 m: NO se mueve y devuelve discrepancia con la distancia", c.action === "keep" && f.getGeometry().getCoordinates()[1] === P[1] && c.discrepancy && Math.abs(c.discrepancy.distance - 14) < 0.5, JSON.stringify(c));
  f = fake({ coordConfirmed: true }, P);
  c = T.applyGnatCoordinate(f, north(0.5));
  check("coordenada confirmada por el usuario: la sincronización no la mueve ni a 0,5 m", c.action === "keep" && f.getGeometry().getCoordinates()[1] === P[1]);
  f = fake({}, null);
  c = T.applyGnatCoordinate(f, north(14));
  check("punto sin coordenada: se adopta la de GNAT", c.action === "adopt-gnat" && f.getGeometry() !== null);

  // Discrepancia de campo guardada en el punto
  f = fake({ gnatMeta: { poleCode: "F1" } });
  T.noteFieldDiscrepancy(f, { field: "tipoEquipo", current: "A", gnat: "B" });
  T.noteFieldDiscrepancy(f, { field: "tipoEquipo", current: "A", gnat: "C" });
  check("la discrepancia de campo queda en gnatMeta (una por campo, la última)", f.get("gnatMeta").poleCode === "F1" && f.get("gnatMeta").fieldDiscrepancies.length === 1 && f.get("gnatMeta").fieldDiscrepancies[0].gnat === "C");

  // Historial: un lote por acción, una sola transacción, observación automática del cambio de código
  const a = fake({ id: "p1", codigo: "F1", tipo: "PUNTO", observaciones: [] }, P);
  const b = fake({ id: "p2", codigo: "F2", tipo: "PUNTO", observaciones: [] }, P);
  const h = T.beginHistory([a, b], ["codigo", "tipo"]);
  a.set("codigo", "F9"); b.set("tipo", "APERTURA");
  const entries = h.commit({ origin: "user", action: "Edición de prueba" });
  await new Promise((r) => setTimeout(r, 10));
  check("commit devuelve una entrada por campo cambiado", entries.length === 2 && entries.some((e) => e.pointId === "p1" && e.field === "codigo" && e.before === "F1" && e.after === "F9") && entries.some((e) => e.pointId === "p2" && e.field === "tipo" && e.before === "PUNTO" && e.after === "APERTURA"), JSON.stringify(entries));
  check("todas las entradas de la acción comparten un solo lote", new Set(entries.map((e) => e.batchId)).size === 1 && entries[0].batchId !== "");
  check("las entradas quedan escritas en el almacén (una sola escritura por lote)", stored.length === 2);
  check("un campo que no cambió no genera entrada", !entries.some((e) => e.field === "numero"));
  const obs = a.get("observaciones");
  check("el cambio de código agrega la observación automática marcada como tal", obs.length === 1 && obs[0].auto === true && /F1/.test(obs[0].text) && /F9/.test(obs[0].text), JSON.stringify(obs));
  check("el campo cambiado registra procedencia del actor", a.get("fieldMeta").codigo.origin === "user" && b.get("fieldMeta").tipo.origin === "user");
  check("el campo no cambiado no recibe procedencia", !(a.get("fieldMeta") || {}).tipo);

  // Un fallo del historial no rompe la edición y avisa una sola vez
  ctx.__failPut = true;
  stored.length = 0;
  const g = fake({ id: "p3", codigo: "F3", tipo: "PUNTO", observaciones: [] }, P);
  let threwCommit = false;
  try {
    for (let i = 0; i < 2; i++) {
      const hh = T.beginHistory([g], ["tipo"]);
      g.set("tipo", i ? "PUNTO" : "APERTURA");
      hh.commit({ origin: "user", action: "x" });
      await new Promise((r) => setTimeout(r, 10));
    }
  } catch { threwCommit = true; }
  check("si el almacén falla, la edición no se rompe", !threwCommit && g.get("tipo") === "PUNTO");
  check("si el almacén falla, avisa con UN solo aviso (no en silencio, no repetido)", toasts.length === 1 && toasts[0].e === true, JSON.stringify(toasts));
});

if (failures) { console.error(`\n${failures} falla(s)`); process.exit(1); }
console.log("\nhistory-wiring-check verde");
