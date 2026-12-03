#!/usr/bin/env node
// R12 — «Postes de red»: intermedios (graphNodes, del recorrido) + precargados (gnat_catalog)
// son UN concepto en la VISTA; el almacenamiento no se funde. Fixtures SINTÉTICOS (FZ####,
// coordenadas inventadas). Nunca toca red ni datos reales.
//
// Regla elegida para el filtro por tipo (la misma que escribe src/app.js):
//   el chip «Postes de red» es un interruptor de visibilidad PROPIO; encendido, los postes de
//   red pasan por el mismo motor de filtros que cualquier fila con tipo = INTERMEDIO. Un filtro
//   de tipo (Postes/Aperturas/Remates) que no incluya INTERMEDIO los oculta; nunca los muestra
//   por accidente. Chip apagado: no se ven, haya o no filtro.
//
//   node tools/harness/network-poles-check.mjs .
//
// exit 0 verde · exit 1 rojo · exit 2 no se pudo leer el fuente
import fs from "node:fs";
import path from "node:path";

const dir = process.argv[2];
if (!dir) { console.error("uso: node tools/harness/network-poles-check.mjs <raíz o build>"); process.exit(2); }
const readFile = (p) => {
  try { return fs.readFileSync(p, "utf8"); } catch (err) {
    console.log(JSON.stringify({ ok: false, check: "network-poles", fail: [`no se pudo leer ${p}: ${err.message}`] }, null, 2));
    process.exit(2);
  }
};
const appSrc = readFile(path.join(dir, "src", "app.js")).replace(/\r\n/g, "\n");
const coreSrc = readFile(path.join(dir, "src", "table-core.js"));
const preSrc = readFile(path.join(dir, "src", "prefetch-core.js"));
const geoSrc = readFile(path.join(dir, "src", "geo-core.js"));

const pass = [];
const fail = [];
const check = (name, got, want) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  (ok ? pass : fail).push(`${name} → esperado ${JSON.stringify(want)}, obtenido ${JSON.stringify(got)}`);
};
const finish = () => {
  console.log(JSON.stringify({ ok: fail.length === 0, check: "network-poles", pass: pass.length, fail }, null, 2));
  process.exit(fail.length ? 1 : 0);
};

const fold = (v) => String(v ?? "").toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").trim();
const EMPTY = "\u0000(vacías)\u0000";
const feature = (props) => ({ get: (k) => props[k] });
const state = { zones: new Map(), statuses: new Map(), points: [], columnFilters: new Map(), supervisors: new Map() };
const env = {
  state, isHex: () => true, getPointCode: (f) => String(f.get("codigo") || ""),
  UNASSIGNED_ZONE_COLOR: "#94A3B8", OPENING_COLOR: "#DC2626", EMPTY_FILTER_KEY: EMPTY,
  LEGACY_COLOR_TO_SUP: {}, HIGH_CONTRAST_PALETTE: [],
  DEFAULT_SUPERVISORS: [{ id: "cc", initials: "CC", name: "x", color: "#FF6D00" }],
  foldText: fold
};

let core;
try {
  const w = {};
  new Function("window", coreSrc)(w);
  core = w.__C_TABLE_CORE.createTableCore(env);
} catch (err) {
  fail.push(`no se pudo cargar table-core.js: ${err.message}`);
  finish();
}
let pre;
try {
  const w = {};
  new Function("window", preSrc)(w);
  pre = w.__C_PREFETCH_CORE;
} catch (err) {
  fail.push(`no se pudo cargar prefetch-core.js: ${err.message}`);
  finish();
}

// ---- fixtures sintéticos
const gn = (code, lon, lat, extra = {}) => ({ code, lonlat: [lon, lat], coci3f: "", sseeCode: "", ...extra });
const graphNodes = [gn("FZ0001", -100.1, -20.1, { sseeCode: "SZ01" }), gn("FZ0002", -100.2, -20.2), gn("FZ0003", -100.3, -20.3)];
const cached = [gn("FZ0002", -100.9, -20.9), gn("FZ0004", -100.4, -20.4), gn("FZ0005", -100.5, -20.5)];
const deepFreeze = (o) => { Object.values(o).forEach((v) => v && typeof v === "object" && deepFreeze(v)); return Object.freeze(o); };
const gnFrozen = deepFreeze(JSON.parse(JSON.stringify(graphNodes)));
const gnBefore = JSON.stringify(gnFrozen);

// ---- 1-4. unión, exclusión, origen, no mutación
const need = (name) => typeof core[name] === "function" || (fail.push(`table-core no expone ${name}`), false);
if (need("unionNetworkPoles")) {
  let out = [];
  try { out = core.unionNetworkPoles(gnFrozen, cached, new Set(["FZ0003"])); } catch (e) { fail.push(`unionNetworkPoles lanzó: ${e.message}`); }
  check("unión por código sin duplicados ni puntos de la tabla", out.map((p) => p.code).sort(), ["FZ0001", "FZ0002", "FZ0004", "FZ0005"]);
  check("origen: recorrido gana el duplicado", out.find((p) => p.code === "FZ0002")?.origen, "recorrido");
  check("origen: recorrido / precarga", [out.find((p) => p.code === "FZ0001")?.origen, out.find((p) => p.code === "FZ0004")?.origen], ["recorrido", "precarga"]);
  check("un poste ya en la tabla de trabajo no se duplica", out.some((p) => p.code === "FZ0003"), false);
  check("el código de la tabla se compara sin distinguir mayúsculas", core.unionNetworkPoles(gnFrozen, [], new Set(["FZ0001"])).some((p) => p.code === "FZ0001"), false);
  check("graphNodes no se muta", JSON.stringify(gnFrozen), gnBefore);
  check("los elementos son copias (no son los objetos de graphNodes)", out.some((p) => gnFrozen.includes(p)), false);
  check("conserva coordenadas y sseeCode", [out.find((p) => p.code === "FZ0001")?.lonlat, out.find((p) => p.code === "FZ0001")?.sseeCode], [[-100.1, -20.1], "SZ01"]);
  check("cache sin lonlat válido se descarta", core.unionNetworkPoles([], [{ code: "FZ0009", lonlat: null }], new Set()).length, 0);
}

// ---- 5-6. columna virtual tipo y regla de filtro
if (need("networkPoleRow") && need("selectNetworkPoles")) {
  const poles = core.unionNetworkPoles(gnFrozen, cached, new Set());
  const row = core.networkPoleRow(poles[0]);
  check("columna tipo de un poste de red = INTERMEDIO", core.columnValues(row, "tipo"), ["INTERMEDIO"]);
  check("el poste de red no tiene zona", core.columnValues(row, "zona"), []);
  check("el código se lee por el mismo columnValues", core.columnValues(row, "codigo"), [poles[0].code]);

  const pipeline = (rows) => rows.filter((r) => core.matchesColumnFilters(r));
  const sel = (show, filter) => {
    state.columnFilters = new Map(filter ? [["tipo", filter]] : []);
    return core.selectNetworkPoles(poles, show, pipeline).length;
  };
  check("chip apagado: no se ven (sin filtro)", sel(false, null), 0);
  check("chip apagado: no se ven (filtro con intermedio)", sel(false, new Set(["intermedio"])), 0);
  check("chip encendido, sin filtro de tipo: se ven todos", sel(true, null), poles.length);
  check("chip encendido + filtro Postes: se ocultan (no es un poste de la tabla)", sel(true, new Set(["punto"])), 0);
  check("chip encendido + filtro Aperturas: se ocultan", sel(true, new Set(["apertura"])), 0);
  check("chip encendido + filtro que incluye intermedio: se ven", sel(true, new Set(["punto", "intermedio"])), poles.length);

  // el filtro por tipo existente sigue igual para las filas normales
  state.columnFilters = new Map([["tipo", new Set(["punto"])]]);
  check("filtro Postes sigue incluyendo un poste", core.matchesColumnFilters(feature({ tipo: "PUNTO" })), true);
  check("filtro Postes sigue incluyendo un remate", core.matchesColumnFilters(feature({ tipo: "PUNTO", esRemate: true })), true);
  check("filtro Postes sigue excluyendo una apertura", core.matchesColumnFilters(feature({ tipo: "APERTURA" })), false);
  // un filtro de estado/supervisor no puede matchear por accidente un poste de red
  state.columnFilters = new Map([["estado", new Set(["ejecutado"])]]);
  check("filtro de estado oculta los postes de red (no tienen estado)", core.selectNetworkPoles(poles, true, pipeline).length, 0);
  state.columnFilters = new Map();
}

// ---- 7. prioridad D/T/F antes que el resto
{
  const mk = (codigo, bloqueId) => feature({ codigo, bloqueId, tipo: "PUNTO" });
  const pts = [mk("AAAA01", ""), mk("BBBB01", "D"), mk("CCCC01", "X"), mk("DDDD01", "T"), mk("EEEE01", "F")];
  if (typeof pre.prioritizeCodes !== "function") fail.push("prefetch-core no expone prioritizeCodes");
  else {
    const items = pre.prioritizeCodes(pts, (f) => f.get("codigo"), core.getPointZoneIds);
    check("prioritizeCodes marca D/T/F con mayor prioridad", items.map((i) => [i.code, i.priority > 0]),
      [["AAAA01", false], ["BBBB01", true], ["CCCC01", false], ["DDDD01", true], ["EEEE01", true]]);
  }
  const mkc = pre.createPrefetchCore({ enumerate: {} });
  check("seedsFromCodes: D/T/F salen antes, estable dentro de cada grupo",
    mkc.seedsFromCodes([{ code: "AAAA01", priority: 0 }, { code: "BBBB01", priority: 1 }, { code: "CCCC01", priority: 0 }, { code: "DDDD01", priority: 1 }]),
    ["BBBB", "DDDD", "AAAA", "CCCC"]);
  check("seedsFromCodes: un prefijo compartido toma la mayor prioridad",
    mkc.seedsFromCodes([{ code: "AAAA01", priority: 0 }, { code: "ZZZZ01", priority: 0 }, { code: "AAAA02", priority: 1 }]), ["AAAA", "ZZZZ"]);
  check("seedsFromCodes: lista de strings sigue funcionando (compatibilidad)", mkc.seedsFromCodes(["FZ0001", "FZ0002", "FZ0101", "ab"]), ["FZ00", "FZ01"]);
}

// ---- 8. S3 en el fuente: la unión sólo se lee, jamás entra a graphNodes, al contorno ni al guardado
{
  const bodyOf = (name) => {
    const i = appSrc.indexOf(name);
    if (i < 0) return null;
    const j = appSrc.indexOf("\n  function ", i + name.length);
    return appSrc.slice(i, j < 0 ? undefined : j);
  };
  const forbidden = /getNetworkPoles|networkCache|networkPoleRows|getVisibleNetworkPoles/;
  for (const fn of ["function generateZonePolygonFromPoints", "function serializeProjectPayload", "function downloadKMZ", "function downloadCSV", "function downloadJSON"]) {
    const b = bodyOf(fn);
    if (b === null) { fail.push(`app.js ya no define ${fn}`); continue; }
    check(`${fn} no lee los postes de red`, forbidden.test(b), false);
  }
  check("geo-core (contorno de zona) no lee los postes de red", forbidden.test(geoSrc), false);

  // Contorno D: depende sólo de los puntos de la tabla; sumar postes precargados no lo cambia.
  const gw = {};
  new Function("window", geoSrc)(gw);
  const dPts = [[-100.0, -20.0], [-100.5, -20.0], [-100.5, -20.5], [-100.0, -20.5]].map((ll, i) =>
    ({ ll, get: (k) => (k === "bloqueId" ? "D" : k === "codigo" ? "FZ01" + i : undefined), getGeometry: () => ({ getCoordinates: () => ll }) }));
  const gstate = { zones: new Map([["D", { id: "D", customRing: null }]]), points: dPts, graphNodes: gnFrozen };
  const geo = gw.__C_GEO_CORE.createGeoCore({
    state: gstate, map: { getView: () => ({ getProjection: () => "p" }) },
    ol: { proj: { toLonLat: (c) => c } }, getPointZoneIds: (f) => [f.get("bloqueId")],
    convexHullLonLat: (pts) => pts.map((p) => p.slice())
  });
  const ringBefore = JSON.stringify(geo.getZoneRingLonLat("D"));
  if (typeof core.unionNetworkPoles === "function") core.unionNetworkPoles(gstate.graphNodes, cached, new Set());
  check("contorno D intacto con postes precargados presentes", JSON.stringify(geo.getZoneRingLonLat("D")), ringBefore);
  check("el estado del proyecto (graphNodes) no cambió", JSON.stringify(gstate.graphNodes), gnBefore);
  const writes = appSrc.split("\n").filter((l) => /state\.graphNodes\s*=[^=]/.test(l) && /networkCache|NetworkPoles|precarg/i.test(l));
  check("ninguna asignación de state.graphNodes usa postes de red/precarga", writes, []);
  check("getNetworkPoles tiene un único dueño en app.js", (appSrc.match(/function getNetworkPoles\b/g) || []).length, 1);
  check("graphNodes sigue guardándose tal cual en el proyecto", /graphNodes: state\.graphNodes,/.test(appSrc), true);
}

// ---- 9. el camino exclusivo desapareció y hay un solo chip
{
  check("showIntermediosInTable no queda como camino exclusivo", (appSrc.match(/showIntermediosInTable/g) || []).length, 0);
  check("el chip viejo «Interm.» no existe", /`Interm\. \(/.test(appSrc), false);
  // R25b·S6: el chip «Postes de red (n)» pasó a ser el segmento «Red (n)» del control de alcance (mismo interruptor).
  check("un solo segmento «Red (n)»", appSrc.split("segBtn(`Red (${").length - 1, 1);
}

// ---- 10. R23·T23f: apagado por defecto en TODA entrada (la bandera no se guarda en el proyecto)
{
  const bodyOf = (name) => {
    const i = appSrc.indexOf(name);
    if (i < 0) return "";
    const j = appSrc.indexOf("\n  function ", i + name.length);
    return appSrc.slice(i, j < 0 ? undefined : j);
  };
  check("estado inicial: showNetworkPoles false", /showNetworkPoles:\s*false/.test(appSrc) && !/showNetworkPoles:\s*true/.test(appSrc), true);
  check("la bandera no se guarda en el proyecto (nada la serializa)", /showNetworkPoles/.test(bodyOf("function serializeProjectPayload")), false);
  const writes = appSrc.split("\n").filter((l) => /showNetworkPoles\s*=[^=]/.test(l)).map((l) => l.trim()).sort();
  check("sólo se escribe: apagar al abrir/crear (load y preset) y el chip", writes, ["if (!undo) state.showNetworkPoles = false;", "state.showNetworkPoles = !state.showNetworkPoles;", "state.showNetworkPoles = false; // R23·T23f"].sort());
  check("loadProjectData (abrir, reciente, importar, proyecto nuevo) apaga los postes de red", /if \(!undo\) state\.showNetworkPoles = false;/.test(bodyOf("function loadProjectData")), true);
  check("deshacer no es abrir un proyecto: pasa { undo: true }", /loadProjectData\(last\.snap, \{ undo: true \}\)/.test(bodyOf("function performUndo")), true);
  check("el preset de PT apaga los postes de red", /state\.showNetworkPoles = false/.test(bodyOf("async function loadPermitPresetData")), true);
  check("tabla y mapa leen UN solo selector (getVisibleNetworkPoles)", (appSrc.match(/selectNetworkPoles\(/g) || []).length, 1);
  const rowsOff = core.selectNetworkPoles([{ code: "FZ0001", lonlat: [-100.0, -20.0], sseeCode: "", coci3f: "" }], false, (r) => r);
  check("con el chip apagado no hay filas de red", rowsOff, []);
}

finish();
