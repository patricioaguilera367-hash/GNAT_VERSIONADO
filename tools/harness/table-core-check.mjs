// Ejecuta de verdad los scripts clásicos extraídos del IIFE, sin navegador ni mapa.
//
// Por qué existe: los chequeos del arnés extraen funciones por texto y las evalúan
// aisladas; ninguno prueba que los archivos CARGUEN juntos. `ui-check` sí abre un
// navegador, pero necesita la página real de GNAT con su mapa, así que sin sesión no
// llega a inyectar nada. Éste cubre ese hueco: carga `catalogs.js` y `table-core.js`
// en un contexto compartido y llama al factory con un env equivalente al de `app.js`.
// Si el wiring se rompe (un nombre del env que falta, el factory mal exportado), acá
// se ve un TypeError en vez de un verde falso.
//
// Los scripts de la extensión declaran `const` de nivel superior y se ven entre sí
// porque comparten el ámbito léxico global del navegador. En `vm` cada script tiene
// su propio ámbito, así que se concatenan en UN script para reproducir esa condición.
import { readFileSync } from "node:fs";
import vm from "node:vm";

// Si falta el módulo, el chequeo tiene que decirlo en su propio formato y no con
// un volcado de pila: el rojo se lee igual que el verde.
const read = (p) => {
  try {
    return readFileSync(new URL(p, import.meta.url), "utf8");
  } catch (error) {
    console.log(JSON.stringify({ modulo: "table-core", checks: "fail", fail: [`no se pudo leer ${p}: ${error.code}`] }, null, 2));
    process.exit(1);
  }
};

const ctx = vm.createContext({ console });
ctx.window = ctx;
ctx.globalThis = ctx;

const source = [
  read("../../src/catalogs.js"),
  read("../../src/table-core.js"),
  `
  const fail = [];
  const ok = (cond, msg) => { if (!cond) fail.push(msg); };

  ok(Boolean(window.__C_CATALOGS), "catalogs.js no dejó window.__C_CATALOGS");
  ok(Boolean(window.__C_TABLE_CORE), "table-core.js no dejó window.__C_TABLE_CORE");
  ok(typeof window.__C_TABLE_CORE?.createTableCore === "function", "createTableCore no es función");

  // Env equivalente al que arma app.js: mismos nombres, valores mínimos reales.
  const env = {
    state: {
      zones: new Map(),
      columnFilters: new Map(),
      filterSups: new Set(),
      supervisors: new Map([["cc", { id: "cc", initials: "cc", name: "CC" }]]),
      statuses: new Map(),
    },
    isHex: (s) => /^#[0-9a-f]{3,8}$/i.test(String(s)),
    getPointCode: (f) => String(f.get("codigo") || ""),
    UNASSIGNED_ZONE_COLOR: "#94A3B8",
    OPENING_COLOR: "#DC2626",
    EMPTY_FILTER_KEY: "__EMPTY__",
    LEGACY_COLOR_TO_SUP: {},
    HIGH_CONTRAST_PALETTE: [],
    DEFAULT_SUPERVISORS: [{ id: "cc", initials: "cc", name: "CC" }],
    foldText: window.__C_CATALOGS.foldText,
  };

  const api = window.__C_TABLE_CORE.createTableCore(env);
  for (const name of ["getPointZoneIds", "getSupId", "compactSummary", "getPointColor", "columnValues", "matchesColumnFilters"]) {
    ok(typeof api[name] === "function", "el factory no devolvió " + name);
  }

  const row = (map) => ({ get: (k) => map[k], getProperties: () => map });
  const apertura = row({ codigo: "P1", tipo: "APERTURA", supervisorId: "cc", estadoEjec: "pendiente" });

  ok(api.getPointColor(apertura) === "#DC2626", "getPointColor(APERTURA) = " + api.getPointColor(apertura));
  ok(api.getSupId(apertura) === "cc", "getSupId con supervisorId cc = " + api.getSupId(apertura));

  env.state.columnFilters = new Map([["sup", new Set(["cc"])]]);
  ok(api.matchesColumnFilters(apertura) === true, "un filtro que incluye cc debe dejar pasar la fila cc");
  env.state.columnFilters = new Map([["sup", new Set(["otro"])]]);
  ok(api.matchesColumnFilters(apertura) === false, "un filtro que no incluye cc debe descartar la fila cc");

  // R23·T23g: decisión pura de «localizar fila» (mira / Alt+clic) y de guardar la vista previa.
  const { decideLocate, shouldSaveView } = window.__C_TABLE_CORE;
  const J = (v) => JSON.stringify(v);
  ok(typeof decideLocate === "function" && typeof shouldSaveView === "function", "table-core no exporta decideLocate/shouldSaveView");
  ok(J(decideLocate(null, 3)) === J({ action: "center", save: true }), "sin vista guardada: centra y guarda = " + J(decideLocate(null, 3)));
  ok(J(decideLocate({ idx: 3, kind: "center" }, 3)) === J({ action: "revert", save: false }), "misma fila ya centrada: revierte = " + J(decideLocate({ idx: 3, kind: "center" }, 3)));
  ok(J(decideLocate({ idx: 3, kind: "pan" }, 3)) === J({ action: "center", save: false }), "misma fila tras paneo: centra SIN volver a guardar = " + J(decideLocate({ idx: 3, kind: "pan" }, 3)));
  ok(J(decideLocate({ idx: 2, kind: "center" }, 3)) === J({ action: "center", save: true }), "otra fila: centra y guarda de nuevo = " + J(decideLocate({ idx: 2, kind: "center" }, 3)));
  ok(shouldSaveView(null, 1) === true && shouldSaveView({ idx: 1, kind: "pan" }, 1) === false && shouldSaveView({ idx: 0, kind: "pan" }, 1) === true, "shouldSaveView: sólo guarda si no hay vista guardada de esa fila");

  window.__PROBE_RESULT = JSON.stringify({ modulo: "table-core", checks: fail.length === 0 ? "ok" : "fail", fail }, null, 2);
  `,
].join("\n;\n");

try {
  vm.runInContext(source, ctx, { filename: "table-core-combinado.js" });
} catch (error) {
  console.log(JSON.stringify({ modulo: "table-core", checks: "fail", fail: [`la carga tiró: ${error.message}`] }, null, 2));
  process.exit(1);
}

const result = JSON.parse(ctx.__PROBE_RESULT);
console.log(JSON.stringify(result, null, 2));
process.exit(result.fail.length === 0 ? 0 : 1);
