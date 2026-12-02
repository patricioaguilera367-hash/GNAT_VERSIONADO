// R21·C4 — leyenda de colores del modo activo.
//
// Pedido del humano: «quiero que la leyenda de colores exista de manera sutil y respetando la
// UI/UX actual, del modo seleccionado, segun los atajos de teclado. que tengan una vista normal
// o plegable o ocultable reactibable desde el menu superior o atajo.»
//
// La lógica (qué entradas, conteos, orden) es pura y se EJECUTA contra fixtures sintéticos, con
// el `getPointColor` real de src/table-core.js. El dibujo, la posición y el atajo se verifican
// sobre el fuente: no hay chequeo ejecutable de cómo se ve (se declara en el reporte).
// Correr contra una versión anterior tiene que dar ROJO por aserciones.
//
//   node tools/harness/legend-check.mjs <dir con src/>
//
// exit 0 todo verde · exit 1 alguna falla · exit 2 no se pudo leer el fuente
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";

const dir = process.argv[2];
if (!dir) {
  console.error("uso: node tools/harness/legend-check.mjs <dir con src/>");
  process.exit(2);
}
const read = (f) => fs.readFileSync(path.join(dir, "src", f), "utf8");
const readOpt = (f) => { try { return read(f); } catch { return null; } };
let app, core, cat, styles, bg;
try {
  app = read("app.js"); core = read("table-core.js"); cat = read("catalogs.js"); styles = read("styles.js"); bg = read("background.js");
} catch (err) {
  console.error(`no se pudo leer el fuente: ${err.message}`);
  process.exit(2);
}
const legendSrc = readOpt("legend-core.js");

const pass = [];
const fail = [];
const check = (name, ok, detail = "") => (ok ? pass : fail).push(ok ? name : `${name} ${detail}`.trim());

// --- carga de los núcleos reales ------------------------------------------------------
const ctx = vm.createContext({ console });
ctx.window = ctx;
vm.runInContext(cat, ctx);
vm.runInContext(core, ctx);
let L = null;
if (legendSrc) {
  try { vm.runInContext(legendSrc, ctx); L = ctx.window.__C_LEGEND_CORE || null; } catch (e) { check("legend-core.js carga", false, e.message); }
}
check("existe src/legend-core.js y expone window.__C_LEGEND_CORE", Boolean(L));

const UNASSIGNED = "#475569";
const OPENING = "#DC2626";
const PALETTE = ["#111111", "#222222", "#333333"];
const isHex = (v) => typeof v === "string" && /^#[0-9a-fA-F]{6}$/.test(v);
const state = {
  colorBy: "zone", points: [], columnFilters: new Map(), filterSups: new Set(),
  zones: new Map([
    ["D", { id: "D", name: "Desconectada", color: "#7F1D1D" }],
    ["T", { id: "T", name: "Trabajo", color: "#00C853" }],
    ["F", { id: "F", name: "Faena", color: "#FF6D00" }]
  ]),
  supervisors: new Map([
    ["default", { id: "default", initials: "—", name: "Sin asignar", color: "#64748B" }],
    ["CC", { id: "CC", initials: "CC", name: "Cesar", color: "#FF6D00" }],
    ["TL", { id: "TL", initials: "TL", name: "Tomas", color: "#2979FF" }]
  ]),
  statuses: new Map([
    ["pendiente", { id: "pendiente", name: "Pendiente", color: "#64748B" }],
    ["ejecutado", { id: "ejecutado", name: "Ejecutado", color: "#16A34A" }]
  ])
};
const api = ctx.window.__C_TABLE_CORE.createTableCore({
  state, isHex, getPointCode: (f) => String(f.get("codigo") || ""), UNASSIGNED_ZONE_COLOR: UNASSIGNED, OPENING_COLOR: OPENING,
  EMPTY_FILTER_KEY: "__EMPTY__", LEGACY_COLOR_TO_SUP: {}, HIGH_CONTRAST_PALETTE: PALETTE,
  DEFAULT_SUPERVISORS: [...state.supervisors.values()], foldText: ctx.window.__C_CATALOGS.foldText
});
const pt = (o) => ({ get: (k) => o[k] });
const FEATS = [
  pt({ codigo: "A1", bloqueId: "D", bloques: ["D"], supervisorId: "CC", estadoEjec: "pendiente", colorPersonalizado: "#22C55E" }),
  pt({ codigo: "A2", bloqueId: "D", bloques: ["D"], supervisorId: "CC", estadoEjec: "ejecutado", colorPersonalizado: "#22C55E" }),
  pt({ codigo: "A3", bloqueId: "T", bloques: ["T"], supervisorId: "TL", estadoEjec: "pendiente", colorPersonalizado: "#A855F7" }),
  pt({ codigo: "A4", bloqueId: "F", bloques: ["F"], supervisorId: "default", estadoEjec: "pendiente" }),
  pt({ codigo: "A5", bloqueId: "", bloques: [], supervisorId: "CC", estadoEjec: "pendiente" }),
  pt({ codigo: "AP", tipo: "APERTURA", bloqueId: "D", bloques: ["D"], supervisorId: "TL", estadoEjec: "pendiente" })
];

const catalogFor = (mode) => ({
  zone: [...state.zones.values()],
  supervisor: [...state.supervisors.values()],
  estado: [...state.statuses.values()],
  propio: []
}[mode].map((x) => ({ label: x.name, color: x.color })));
const UNASSIGNED_LABEL = { zone: "Sin zona", supervisor: "Sin supervisor", estado: "Sin estado", propio: "Sin color" };
const legend = (mode, features = FEATS) => {
  state.colorBy = mode;
  return L.buildLegend({
    features, getColor: api.getPointColor, catalog: catalogFor(mode),
    openingColor: mode === "propio" ? null : OPENING, unassignedColor: UNASSIGNED, unassignedLabel: UNASSIGNED_LABEL[mode]
  });
};
const show = (e) => e.map((x) => `${x.label}=${x.count}`).join("|");

if (L) {
  const want = (name, mode, expected, features) => {
    const got = show(legend(mode, features));
    check(name, got === expected, `esperado «${expected}», obtenido «${got}»`);
  };
  // zona: sólo lo presente, con conteos, en el orden del catálogo, la apertura aparte, «sin zona» al final
  want("zona: entradas, conteos y orden", "zone", "Desconectada=2|Trabajo=1|Faena=1|Apertura=1|Sin zona=1");
  check("zona: cada entrada lleva el color real del mapa", legend("zone").find((e) => e.label === "Trabajo")?.color === "#00C853");
  check("zona: el total de conteos es el de puntos en pantalla", legend("zone").reduce((n, e) => n + e.count, 0) === FEATS.length);
  want("supervisor: entradas, conteos y orden (catálogo, apertura aparte)", "supervisor", "Sin asignar=1|Cesar=3|Tomas=1|Apertura=1");
  want("estado: entradas, conteos y orden", "estado", "Pendiente=4|Ejecutado=1|Apertura=1");
  // propio: colores personalizados por cantidad y «Sin color» al final; sin «Apertura»
  want("propio: colores por cantidad y «Sin color» al final", "propio", "#22C55E=2|#A855F7=1|Sin color=3");
  check("propio: no hay entrada «Apertura»", !legend("propio").some((e) => e.label === "Apertura"));
  // filtrar: sólo lo que queda en pantalla
  want("al filtrar, desaparecen las entradas sin puntos", "zone", "Trabajo=1", FEATS.filter((f) => f.get("bloqueId") === "T"));
  check("sin puntos en pantalla, la leyenda queda vacía", legend("zone", []).length === 0);
  check("cambiar de modo cambia el conjunto de entradas", show(legend("zone")) !== show(legend("supervisor")));
  // un cambio de color personalizado se refleja (modo propio)
  FEATS[0].get = (k) => ({ ...{ codigo: "A1", bloqueId: "D", bloques: ["D"], supervisorId: "CC", estadoEjec: "pendiente" } })[k];
  want("propio: borrar el color de un punto lo pasa a «Sin color»", "propio", "#22C55E=1|#A855F7=1|Sin color=4");
  // colores compartidos en el catálogo: una línea
  const shared = L.buildLegend({
    features: [pt({ c: "#111111" }), pt({ c: "#111111" })], getColor: (f) => f.get("c"),
    catalog: [{ label: "Uno", color: "#111111" }, { label: "Dos", color: "#111111" }], unassignedColor: UNASSIGNED, unassignedLabel: "Sin"
  });
  check("dos nombres con el mismo color son una sola línea con el conteo junto",
    shared.length === 1 && shared[0].count === 2 && /Uno/.test(shared[0].label) && /Dos/.test(shared[0].label), show(shared));
  // tres estados
  check("tres estados: normal, plegada, oculta", JSON.stringify(L.LEGEND_MODES) === JSON.stringify(["normal", "plegada", "oculta"]));
  check("el atajo recorre normal → plegada → oculta → normal",
    L.nextLegendMode("normal") === "plegada" && L.nextLegendMode("plegada") === "oculta" && L.nextLegendMode("oculta") === "normal");
  check("un valor guardado desconocido vuelve a normal", L.normalizeLegendMode("basura") === "normal" && L.normalizeLegendMode(null) === "normal");
}

// --- cableado (sobre el fuente) -------------------------------------------------------
const idx = (n) => bg.indexOf(`src/${n}.js`);
check("background.js carga legend-core.js antes de app.js", idx("legend-core") > 0 && idx("legend-core") < idx("app"));
check("app.js consume window.__C_LEGEND_CORE", /__C_LEGEND_CORE/.test(app));
check("app.js no reimplementa la agrupación de la leyenda", (app.match(/buildLegend\(/g) || []).length === 1);
const kStart = app.indexOf("const onKeyDown = (ev) => {");
const keyBody = kStart < 0 ? "" : app.slice(kStart, app.indexOf('doc.addEventListener("keydown", onKeyDown)'));
check("atajo L: sin modificadores y no en campos de texto",
  /!ev\.ctrlKey && !ev\.metaKey && !ev\.altKey && ev\.key\.toLowerCase\(\) === "l" && !inInput/.test(keyBody));
check("atajo L: recorre los estados con nextLegendMode", /nextLegendMode\(state\.legendMode\)/.test(keyBody));
check("menú Vista: «Leyenda de colores» con los tres estados", /Leyenda de colores/.test(app) && /Plegada/.test(app) && /Oculta/.test(app));
check("el estado se recuerda entre sesiones (localStorage)", /localStorage/.test(app) && /centrality\.legendMode/.test(app));
check("la leyenda se actualiza al refrescar la vista (refreshAll)", /function refreshAll\(\) \{[\s\S]{0,200}renderLegend\(\)/.test(app));
check("posición: abajo a la izquierda, anclada al mapa", /legend\.style\.left/.test(app) && /legend\.style\.bottom/.test(app));
const rule = (sel) => { const i = styles.indexOf(`${sel} {`); return i < 0 ? null : styles.slice(i, styles.indexOf("}", i) + 1); };
const lg = rule(".legend");
check("CSS: .legend sutil (translúcida) y que no tapa el mapa más allá de sí misma",
  Boolean(lg) && /rgba\(255, 255, 255, 0\.\d+\)/.test(lg) && /pointer-events:\s*auto/.test(lg) && /max-width:/.test(lg));
const lr = rule(".legend-row");
check("CSS: texto de la leyenda ≥ 11px", Boolean(lr) && parseFloat((lr.match(/font-size:\s*([\d.]+)px/) || [])[1]) >= 11);
check("CSS: el estado oculto no ocupa lugar", /\.legend\.hidden\s*\{[^}]*display:\s*none/.test(styles));

console.log(JSON.stringify({ check: "legend R21·C4", build: dir, pass, fail }, null, 2));
process.exit(fail.length ? 1 : 0);
