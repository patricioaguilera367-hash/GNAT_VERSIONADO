#!/usr/bin/env node
// Verifica la regla de visibilidad por supervisor: «la fila de un supervisor oculto
// desaparece y las demás se quedan».
//
// Dos fuentes reales, como color-by-check:
//   1. El motor de filtrado `matchesColumnFilters`/`columnValues` (src/table-core.js),
//      que es la referencia correcta: un filtro de inclusión sobre la columna `sup`.
//      Ocultar "cc" es guardar el complemento (el conjunto del resto de los supervisores).
//   2. El predicado de supervisor que vive dentro de `getFilteredPoints` (src/app.js).
//      Tiene que acordar con el motor. Antes de la consolidación lee `filterSups` al
//      revés: muestra exactamente lo que debería ocultar.
//
//   node tools/harness/filter-check.mjs .
//   node tools/harness/filter-check.mjs <build-versions/centrality_vX>
//
// exit 0 verde · exit 1 rojo · exit 2 no se pudo leer el fuente
import fs from "node:fs";
import path from "node:path";

const dir = process.argv[2];
if (!dir) {
  console.error("uso: node tools/harness/filter-check.mjs <raíz o build>");
  process.exit(2);
}

const readFile = (p) => {
  try {
    return fs.readFileSync(p, "utf8");
  } catch (err) {
    console.log(
      JSON.stringify({ ok: false, check: "filter-sup", fail: [`no se pudo leer ${p}: ${err.message}`] }, null, 2)
    );
    process.exit(2);
  }
};

const appSrc = readFile(path.join(dir, "src", "app.js"));
const coreSrc = readFile(path.join(dir, "src", "table-core.js"));

const pass = [];
const fail = [];
const check = (name, got, want) => {
  (got === want ? pass : fail).push(`${name} → esperado ${want}, obtenido ${got}`);
};

// --- arnes falso -----------------------------------------------------------
const fold = (v) => String(v ?? "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim();
const isHex = (v) => typeof v === "string" && /^#[0-9a-fA-F]{6}$/.test(v);

const feature = (props) => ({ get: (k) => props[k] });
const ccRow = feature({ supervisorId: "cc" });
const otroRow = feature({ supervisorId: "otro" });

const state = {
  zones: new Map(),
  statuses: new Map(),
  points: [ccRow, otroRow],
  columnFilters: new Map(),
  supervisors: new Map([
    ["cc", { id: "cc", initials: "CC", name: "César Castro", color: "#FF6D00" }],
    ["otro", { id: "otro", initials: "OT", name: "Otro Supervisor", color: "#2979FF" }]
  ])
};

const env = {
  state,
  isHex,
  getPointCode: (f) => String(f.get("codigo") || ""),
  UNASSIGNED_ZONE_COLOR: "#94A3B8",
  OPENING_COLOR: "#DC2626",
  EMPTY_FILTER_KEY: "\u0000(vacías)\u0000",
  LEGACY_COLOR_TO_SUP: {},
  HIGH_CONTRAST_PALETTE: [],
  DEFAULT_SUPERVISORS: [{ id: "cc", initials: "CC", name: "César Castro", color: "#FF6D00" }],
  foldText: fold
};

// Carga el motor real: table-core.js es un script clásico que asigna a window.
let core;
try {
  const fakeWindow = {};
  new Function("window", coreSrc)(fakeWindow);
  core = fakeWindow.__C_TABLE_CORE.createTableCore(env);
} catch (err) {
  console.log(JSON.stringify({ ok: false, check: "filter-sup", fail: [`no se pudo cargar table-core.js: ${err.message}`] }, null, 2));
  process.exit(1);
}

// --- la regla a través del motor (referencia) ------------------------------
// Ocultar "cc" = guardar el conjunto de inclusión con el complemento: sólo "ot".
const runEngine = (filter) => {
  state.columnFilters = new Map(filter ? [["sup", new Set(filter)]] : []);
  return {
    cc: core.matchesColumnFilters(ccRow),
    otro: core.matchesColumnFilters(otroRow)
  };
};

let r = runEngine(["ot"]);
check("motor: ocultar cc descarta la fila cc", r.cc, false);
check("motor: ocultar cc mantiene la fila otro", r.otro, true);
r = runEngine(["cc"]);
check("motor: ocultar otro descarta la fila otro", r.otro, false);
check("motor: ocultar otro mantiene la fila cc", r.cc, true);
r = runEngine(null);
check("motor: sin filtro pasan las dos", r.cc && r.otro, true);

// --- el predicado de supervisor de app.js tiene que acordar -----------------
const legacyIdx = appSrc.indexOf("state.filterSups");
if (legacyIdx >= 0) {
  // Extrae la línea real del predicado dentro de getFilteredPoints y la evalúa.
  const lineStart = appSrc.lastIndexOf("\n", legacyIdx) + 1;
  const lineEnd = appSrc.indexOf("\n", legacyIdx);
  const line = appSrc.slice(lineStart, lineEnd < 0 ? appSrc.length : lineEnd).trim();
  const condMatch = /if\s*\(([\s\S]*)\)\s*return\s*false\s*;/.exec(line);
  if (!condMatch) {
    fail.push(`no se pudo extraer el predicado de supervisor de: ${line}`);
  } else {
    let hidesRow;
    try {
      hidesRow = new Function("state", "getSupId", "f", `return (${condMatch[1]});`);
    } catch (err) {
      fail.push(`el predicado de supervisor no evaluó: ${err.message}`);
    }
    if (hidesRow) {
      const legacyState = { ...state, filterSups: new Set(["cc"]) };
      const ccHidden = hidesRow(legacyState, core.getSupId, ccRow);
      const otroHidden = hidesRow(legacyState, core.getSupId, otroRow);
      check("predicado app: ocultar cc descarta la fila cc", ccHidden, true);
      check("predicado app: ocultar cc mantiene la fila otro", otroHidden, false);
    }
  }
} else {
  check("consolidación: no queda ninguna referencia a filterSups en app.js", appSrc.includes("filterSups"), false);
}

console.log(JSON.stringify({ ok: fail.length === 0, check: "filter-sup", pass, fail }, null, 2));
process.exit(fail.length ? 1 : 0);
