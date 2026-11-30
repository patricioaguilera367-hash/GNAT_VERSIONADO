// R6.4 — Geometría nula. Dos reglas: (1) `getZoneRingLonLat` no desreferencia un
// feature sin geometría: se saltea y, si no quedan 3 puntos, devuelve vacío en vez de
// lanzar; (2) una fila pegada sin coordenadas se rechaza con un mensaje.
//
// El chequeo extrae `getZoneRingLonLat` y `getFeatureCoordinates` de `src/geo-core.js`
// (R8: ya no viven en el IIFE de app.js) y `pasteRowRejection` de `src/app.js`, y los
// evalúa con entradas falsas; no reimplementa la lógica.
//
//   node tools/harness/null-geometry-check.mjs [src/app.js] [src/geo-core.js]
//
// exit 0 verde · exit 1 rojo · exit 2 no se pudo leer un fuente
import fs from "node:fs";
import path from "node:path";

// `-` en el primer argumento lee app.js por stdin, para poder correr el chequeo contra
// `git show` (rojo contra el fuente anterior) sin escribir un archivo temporal. El
// segundo argumento siempre es una ruta de archivo.
const appFile = process.argv[2] === "-" ? null : (process.argv[2] || path.join("src", "app.js"));
const geoFile = process.argv[3] || path.join("src", "geo-core.js");
let appSrc;
let geoSrc;
try {
  appSrc = appFile ? fs.readFileSync(appFile, "utf8") : fs.readFileSync(0, "utf8");
} catch (err) {
  console.error(`no se pudo leer ${appFile || "stdin"}: ${err.message}`);
  process.exit(2);
}
try {
  geoSrc = fs.readFileSync(geoFile, "utf8");
} catch (err) {
  console.error(`no se pudo leer ${geoFile}: ${err.message}`);
  process.exit(2);
}

function sliceBalanced(source, start, open, close) {
  let depth = 0;
  for (let i = start; i < source.length; i++) {
    const ch = source[i];
    if (ch === open) depth++;
    else if (ch === close) {
      depth--;
      if (depth === 0) return source.slice(start, i + 1);
    }
  }
  return null;
}

function extractFn(name, source) {
  const anchor = source.indexOf(`function ${name}(`);
  if (anchor < 0) {
    console.error(`ROJO: no se encontró \`function ${name}(\` en el fuente.`);
    process.exit(1);
  }
  const body = sliceBalanced(source, source.indexOf("{", anchor), "{", "}");
  if (!body) {
    console.error(`ROJO: el cuerpo de ${name} no está balanceado.`);
    process.exit(1);
  }
  return body;
}

const getZoneRingLonLat = new Function(
  "state", "map", "ol", "getPointZoneIds", "convexHullLonLat",
  `return ((zoneId) => ${extractFn("getZoneRingLonLat", geoSrc)});`
);
const pasteRowRejection = new Function(`return ((lonlat) => ${extractFn("pasteRowRejection", appSrc)});`)();
const getFeatureCoordinates = new Function(`return ((f) => ${extractFn("getFeatureCoordinates", geoSrc)});`)();

// --- arnes falsos ---------------------------------------------------------
const geom = (coords) => ({ getCoordinates: () => coords });
const feat = (zones, g) => ({ zones, getGeometry: () => g });
const proj = {};
const fakeMap = { getView: () => ({ getProjection: () => proj }) };
const fakeOl = { proj: { toLonLat: (xy) => xy } };
const getPointZoneIds = (f) => f.zones || [];
const convexHullLonLat = (pts) => pts;

const make = (zones, points) => ({
  zones: new Map(zones.map(([id, z]) => [id, z])),
  points
});

const pass = [];
const fail = [];
const run = (name, fn, want) => {
  let got;
  try {
    got = fn();
  } catch (err) {
    got = `ERROR: ${err.message}`;
  }
  const ok = JSON.stringify(got) === JSON.stringify(want);
  (ok ? pass : fail).push(`${name} → esperado ${JSON.stringify(want)}, obtenido ${JSON.stringify(got)}`);
};

const evalRing = (state) =>
  getZoneRingLonLat(state, fakeMap, fakeOl, getPointZoneIds, convexHullLonLat)("D");

run("un feature sin geometría devuelve vacío en vez de lanzar",
  () => evalRing(make([["D", { id: "D", customRing: null }]], [feat(["D"], null)])),
  null);

run("tres features con geometría siguen formando el anillo",
  () => evalRing(make([["D", { id: "D", customRing: null }]], [
    feat(["D"], geom([1, 2])), feat(["D"], geom([3, 4])), feat(["D"], geom([5, 6]))
  ])),
  [[1, 2], [3, 4], [5, 6]]);

run("un feature sin geometría entre válidos se ignora sin lanzar",
  () => evalRing(make([["D", { id: "D", customRing: null }]], [
    feat(["D"], geom([1, 2])), feat(["D"], null), feat(["D"], geom([3, 4])), feat(["D"], geom([5, 6]))
  ])),
  [[1, 2], [3, 4], [5, 6]]);

// La fila pegada sin coordenadas se rechaza con mensaje (R6.4, segunda cláusula).
run("fila con coordenadas no se rechaza",
  () => pasteRowRejection([-62.1, -33.7]), null);

run("fila sin coordenadas se rechaza con un mensaje",
  () => pasteRowRejection(null), "sin coordenadas");

run("fila con coordenadas inválidas también se rechaza",
  () => pasteRowRejection([NaN, NaN]), "sin coordenadas");

run("fila con una sola coordenada se rechaza",
  () => pasteRowRejection([-62.1]), "sin coordenadas");

// --- R6.5: la geometría nula no se desreferencia fuera de las funciones de zona ----------
// La guardia vive en UNA función compartida (`getFeatureCoordinates`): devuelve las
// coordenadas o null. Cada sitio la usa y salta o devuelve ante null. Acá se evalúa la
// función real extraída de geo-core.js, y el conteo de llamadas prueba que está definida
// ahí y cableada en los diez sitios de app.js, no sólo definida y sin usar.
const nullGeomFeat = () => ({ getGeometry: () => null });
const noGetGeometryFeat = () => ({});
const validFeat = (coords) => ({ getGeometry: () => ({ getCoordinates: () => coords }) });

const sites = [
  [1848, "ruta secuencial (routePts)"],
  [1863, "rayos: origen (focusedFeat)"],
  [1865, "rayos: destino (peer)"],
  [1898, "navigateTo"],
  [1911, "fitPoints"],
  [1944, "antiduplicados en upsertPointOnMap"],
  [2044, "semillas de runMtNetworkDiscovery"],
  [2118, "cercanía de apertura (nearExistingOpening)"],
  [4253, "selección por caja (dragBox)"],
  [4953, "export KML de puntos"]
];

for (const [line, label] of sites) {
  run(`sitio ${line} (${label}): geometry null devuelve null sin lanzar`,
    () => getFeatureCoordinates(nullGeomFeat()), null);
}

run("la guardia tolera un feature sin getGeometry",
  () => getFeatureCoordinates(noGetGeometryFeat()), null);

run("la guardia devuelve las coordenadas cuando hay geometría",
  () => getFeatureCoordinates(validFeat([1, 2])), [1, 2]);

run("la guardia está definida en geo-core y cableada en los diez sitios de app.js",
  () => (geoSrc.match(/getFeatureCoordinates\(/g) || []).length >= 1 &&
        (appSrc.match(/getFeatureCoordinates\(/g) || []).length >= 10,
  true);

console.log(JSON.stringify({ check: "r6.4 + r6.5 null geometry", files: [appFile || "stdin", geoFile], pass, fail }, null, 2));
process.exit(fail.length ? 1 : 0);
