#!/usr/bin/env node
// Verifica que el filtro de puntos por zona vive en el motor único de filtros de columna
// (`columnFilters["zona"]`, claves VISIBLES) y no en un conjunto propio (`hiddenZones`).
//
// Reglas que fija, sin cambiar el comportamiento anterior:
//   - Ocultar una zona descarta las filas que sólo están en ella y deja las demás.
//   - Una fila con varias zonas se ve mientras ALGUNA esté visible (antes: `every` oculta).
//   - «Sin zona» (`__NONE__`) es la clave de vacío del motor.
//   - Mostrar todas borra el filtro; crear una zona con filtro activo la deja visible;
//     borrar una zona quita su clave.
//
//   node tools/harness/zone-filter-check.mjs .
//
// exit 0 verde · exit 1 rojo · exit 2 no se pudo leer el fuente
import fs from "node:fs";
import path from "node:path";

const dir = process.argv[2];
if (!dir) {
  console.error("uso: node tools/harness/zone-filter-check.mjs <raíz o build>");
  process.exit(2);
}
const readFile = (p) => {
  try {
    return fs.readFileSync(p, "utf8");
  } catch (err) {
    console.log(JSON.stringify({ ok: false, check: "zone-filter", fail: [`no se pudo leer ${p}: ${err.message}`] }, null, 2));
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
const EMPTY = "\u0000(vacías)\u0000";
const feature = (props) => ({ get: (k) => props[k] });

const state = {
  zones: new Map([["A", { id: "A" }], ["B", { id: "B" }]]),
  statuses: new Map(),
  points: [],
  columnFilters: new Map(),
  supervisors: new Map()
};
const env = {
  state,
  isHex: () => true,
  getPointCode: () => "",
  UNASSIGNED_ZONE_COLOR: "#94A3B8",
  OPENING_COLOR: "#DC2626",
  EMPTY_FILTER_KEY: EMPTY,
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
  console.log(JSON.stringify({ ok: false, check: "zone-filter", fail: [`no se pudo cargar table-core.js: ${err.message}`] }, null, 2));
  process.exit(1);
}

const soloA = feature({ bloques: ["A"] });
const soloB = feature({ bloques: ["B"] });
const ambas = feature({ bloques: ["A", "B"] });
const sinZona = feature({ bloques: [] });

// Misma clave que usa app.js: id plegado; «Sin zona» es la clave de vacío.
const zoneKey = (id) => (id === "__NONE__" ? EMPTY : fold(id));
const keysOf = () => [...state.zones.keys()].map(zoneKey).concat(EMPTY);
const pasa = (filter, f) => {
  state.columnFilters = new Map(filter ? [["zona", filter]] : []);
  return core.matchesColumnFilters(f);
};

if (typeof core.withKeyVisible !== "function") {
  fail.push("withKeyVisible no existe en table-core: la edición del filtro de zonas no tiene un solo dueño");
} else {
  const sinA = core.withKeyVisible(null, keysOf(), zoneKey("A"), false);
  check("ocultar A descarta una fila sólo-A", pasa(sinA, soloA), false);
  check("ocultar A deja una fila sólo-B", pasa(sinA, soloB), true);
  check("ocultar A deja una fila con A y B", pasa(sinA, ambas), true);
  check("ocultar A deja la fila sin zona", pasa(sinA, sinZona), true);

  const sinAB = core.withKeyVisible(sinA, keysOf(), zoneKey("B"), false);
  check("ocultar A y B oculta la fila con A y B", pasa(sinAB, ambas), false);
  check("ocultar A y B deja la fila sin zona (su clave sigue visible)", pasa(sinAB, sinZona), true);

  const sinNone = core.withKeyVisible(null, keysOf(), zoneKey("__NONE__"), false);
  check("ocultar «Sin zona» oculta la fila sin zona", pasa(sinNone, sinZona), false);
  check("ocultar «Sin zona» deja las filas con zona", pasa(sinNone, soloA), true);
  check("mostrar «Sin zona» de nuevo borra el filtro (null)", core.withKeyVisible(sinNone, keysOf(), zoneKey("__NONE__"), true), null);

  check("mostrar todas borra el filtro (null)", core.withKeyVisible(sinA, keysOf(), zoneKey("A"), true), null);

  // Zona nueva con filtro activo: se suma, o quedaría oculta sin que nadie lo pidiera.
  state.zones.set("C", { id: "C" });
  const soloC = feature({ bloques: ["C"] });
  check("sin sumarla, la zona nueva queda oculta (por qué hace falta sumarla)", pasa(sinA, soloC), false);
  const conC = core.withKeyVisible(sinA, keysOf(), zoneKey("C"), true);
  check("sumarla al crearla la deja ver", pasa(conC, soloC), true);
  check("sumarla no revive la zona que estaba oculta", pasa(conC, soloA), false);

  // Borrar una zona quita su clave del filtro.
  state.zones.delete("C");
  const trasBorrar = core.withKeyVisible(conC, keysOf(), zoneKey("C"), false);
  check("borrar C quita su clave del filtro", trasBorrar.has(zoneKey("C")), false);
  check("borrar C no revive la zona A que seguía oculta", pasa(trasBorrar, soloA), false);
}

// Un solo dueño: el conjunto propio tiene que haber desaparecido.
check("consolidación: no queda ninguna referencia a hiddenZones en app.js", appSrc.includes("hiddenZones"), false);
const sliceOf = (from, to) => appSrc.slice(appSrc.indexOf(from), appSrc.indexOf(to));
check("createZone suma la zona nueva al filtro activo", /setZoneVisible\(/.test(sliceOf("function createZone", "function deleteZone")), true);
check("deleteZone quita la clave de la zona borrada", /withKeyVisible\(|setZoneVisible\(/.test(sliceOf("function deleteZone", "const statusKey")), true);

console.log(JSON.stringify({ ok: fail.length === 0, check: "zone-filter", pass, fail }, null, 2));
process.exit(fail.length ? 1 : 0);
