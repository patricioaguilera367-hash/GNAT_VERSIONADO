#!/usr/bin/env node
// Verifica que el filtro por tipo (Postes / Aperturas / Remates) vive en el motor único de
// filtros de columna y no en un estado propio (`filterTypes`).
//
// Regla que fija el comportamiento anterior, sin cambiarlo:
//   - Postes     : muestra postes y remates (un remate también es un punto).
//   - Aperturas  : muestra sólo aperturas.
//   - Remates    : muestra sólo remates.
//   - Combinados : unión (un fila pasa si cumple cualquiera de los tipos marcados).
//   - Sin filtro : pasan todas.
//
//   node tools/harness/type-filter-check.mjs .
//
// exit 0 verde · exit 1 rojo · exit 2 no se pudo leer el fuente
import fs from "node:fs";
import path from "node:path";

const dir = process.argv[2];
if (!dir) {
  console.error("uso: node tools/harness/type-filter-check.mjs <raíz o build>");
  process.exit(2);
}
const readFile = (p) => {
  try {
    return fs.readFileSync(p, "utf8");
  } catch (err) {
    console.log(JSON.stringify({ ok: false, check: "type-filter", fail: [`no se pudo leer ${p}: ${err.message}`] }, null, 2));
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

const fold = (v) => String(v ?? "").toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").trim();
const feature = (props) => ({ get: (k) => props[k] });
const poste = feature({ tipo: "PUNTO" });
const remate = feature({ tipo: "PUNTO", esRemate: true });
const apertura = feature({ tipo: "APERTURA" });
const sinTipo = feature({});

const state = { zones: new Map(), statuses: new Map(), points: [], columnFilters: new Map(), supervisors: new Map() };
const env = {
  state,
  isHex: () => true,
  getPointCode: () => "",
  UNASSIGNED_ZONE_COLOR: "#94A3B8",
  OPENING_COLOR: "#DC2626",
  EMPTY_FILTER_KEY: "\u0000(vacías)\u0000",
  LEGACY_COLOR_TO_SUP: {},
  HIGH_CONTRAST_PALETTE: [],
  DEFAULT_SUPERVISORS: [{ id: "cc", initials: "CC", name: "x", color: "#FF6D00" }],
  foldText: fold
};

let core;
try {
  const fakeWindow = {};
  new Function("window", coreSrc)(fakeWindow);
  core = fakeWindow.__C_TABLE_CORE.createTableCore(env);
} catch (err) {
  console.log(JSON.stringify({ ok: false, check: "type-filter", fail: [`no se pudo cargar table-core.js: ${err.message}`] }, null, 2));
  process.exit(1);
}

const pasa = (types, f) => {
  state.columnFilters = new Map(types ? [["tipo", new Set(types.map(fold))]] : []);
  return core.matchesColumnFilters(f);
};

check("sin filtro pasan todas", [poste, remate, apertura, sinTipo].every((f) => pasa(null, f)), true);

check("Postes: deja pasar un poste", pasa(["PUNTO"], poste), true);
check("Postes: deja pasar un remate", pasa(["PUNTO"], remate), true);
check("Postes: descarta una apertura", pasa(["PUNTO"], apertura), false);
check("Postes: una fila sin tipo cuenta como poste", pasa(["PUNTO"], sinTipo), true);

check("Aperturas: deja pasar una apertura", pasa(["APERTURA"], apertura), true);
check("Aperturas: descarta un poste", pasa(["APERTURA"], poste), false);
check("Aperturas: descarta un remate", pasa(["APERTURA"], remate), false);

check("Remates: deja pasar un remate", pasa(["REMATE"], remate), true);
check("Remates: descarta un poste", pasa(["REMATE"], poste), false);
check("Remates: descarta una apertura", pasa(["REMATE"], apertura), false);

check("Postes + Aperturas: pasa una apertura", pasa(["PUNTO", "APERTURA"], apertura), true);
check("Postes + Aperturas: pasa un poste", pasa(["PUNTO", "APERTURA"], poste), true);
check("Aperturas + Remates: descarta un poste", pasa(["APERTURA", "REMATE"], poste), false);

// El estado propio tiene que haber desaparecido: un solo dueño del filtrado por tipo.
check("consolidación: no queda ninguna referencia a filterTypes en app.js", appSrc.includes("filterTypes"), false);

console.log(JSON.stringify({ ok: fail.length === 0, check: "type-filter", pass, fail }, null, 2));
process.exit(fail.length ? 1 : 0);
