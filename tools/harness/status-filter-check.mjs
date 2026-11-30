#!/usr/bin/env node
// Verifica que el filtro por estado de ejecución vive en el motor único de filtros de columna
// (`columnFilters["estado"]`) y no en un estado propio (`hiddenStatuses`).
//
// Reglas que fija, sin cambiar el comportamiento anterior:
//   - Ocultar un estado descarta sus filas y deja las demás.
//   - Mostrar todos equivale a no filtrar (el filtro desaparece, no queda un conjunto lleno).
//   - Un estado creado DESPUÉS de filtrar se ve: el filtro guarda lo visible, así que crear
//     un estado tiene que sumarlo, o quedaría oculto sin que nadie lo pidiera.
//   - Una fila con un estado desconocido sigue visible (antes sólo se ocultaba lo listado).
//
//   node tools/harness/status-filter-check.mjs .
//
// exit 0 verde · exit 1 rojo · exit 2 no se pudo leer el fuente
import fs from "node:fs";
import path from "node:path";

const dir = process.argv[2];
if (!dir) {
  console.error("uso: node tools/harness/status-filter-check.mjs <raíz o build>");
  process.exit(2);
}
const readFile = (p) => {
  try {
    return fs.readFileSync(p, "utf8");
  } catch (err) {
    console.log(JSON.stringify({ ok: false, check: "status-filter", fail: [`no se pudo leer ${p}: ${err.message}`] }, null, 2));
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
  zones: new Map(),
  statuses: new Map([
    ["pendiente", { id: "pendiente", name: "Pendiente" }],
    ["ejecutado", { id: "ejecutado", name: "Ejecutado" }]
  ]),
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
  console.log(JSON.stringify({ ok: false, check: "status-filter", fail: [`no se pudo cargar table-core.js: ${err.message}`] }, null, 2));
  process.exit(1);
}

const pend = feature({ estadoEjec: "pendiente" });
const ejec = feature({ estadoEjec: "ejecutado" });
const sinEstado = feature({});
const desconocido = feature({ estadoEjec: "borrado_en_otro_proyecto" });

const keysOf = () => [...state.statuses.values()].map((s) => fold(s.name)).concat(EMPTY);
const pasa = (filter, f) => {
  state.columnFilters = new Map(filter ? [["estado", filter]] : []);
  return core.matchesColumnFilters(f);
};

if (typeof core.withKeyVisible !== "function") {
  fail.push("withKeyVisible no existe en table-core: la edición del filtro de estados no tiene un solo dueño");
} else {
  // Ocultar "Ejecutado" desde «sin filtro».
  const sinEjecutado = core.withKeyVisible(null, keysOf(), "ejecutado", false);
  check("ocultar Ejecutado descarta sus filas", pasa(sinEjecutado, ejec), false);
  check("ocultar Ejecutado deja las de Pendiente", pasa(sinEjecutado, pend), true);
  check("ocultar Ejecutado deja las filas sin estado (valen Pendiente)", pasa(sinEjecutado, sinEstado), true);
  check("ocultar Ejecutado deja las de un estado desconocido", pasa(sinEjecutado, desconocido), true);

  // Volver a mostrarlo equivale a no filtrar.
  const vuelto = core.withKeyVisible(sinEjecutado, keysOf(), "ejecutado", true);
  check("mostrar todos de nuevo borra el filtro (null)", vuelto, null);

  // Un estado creado después de filtrar se ve.
  state.statuses.set("urgente", { id: "urgente", name: "Urgente" });
  const urgente = feature({ estadoEjec: "urgente" });
  check("sin sumarlo, el estado nuevo queda oculto (por qué hace falta sumarlo)", pasa(sinEjecutado, urgente), false);
  const conNuevo = core.withKeyVisible(sinEjecutado, keysOf(), "urgente", true);
  check("sumarlo al crearlo lo deja ver", pasa(conNuevo, urgente), true);
  check("sumarlo no revive el estado que estaba oculto", pasa(conNuevo, ejec), false);
  state.statuses.delete("urgente");
}

// El estado propio tiene que haber desaparecido: un solo dueño del filtrado por estado.
check("consolidación: no queda ninguna referencia a hiddenStatuses en app.js", appSrc.includes("hiddenStatuses"), false);
check("createStatus suma el estado nuevo al filtro activo", /setStatusVisible\(/.test(appSrc.slice(appSrc.indexOf("function createStatus"), appSrc.indexOf("function assignStatusToIndices"))), true);

console.log(JSON.stringify({ ok: fail.length === 0, check: "status-filter", pass, fail }, null, 2));
process.exit(fail.length ? 1 : 0);
