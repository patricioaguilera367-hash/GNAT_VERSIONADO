#!/usr/bin/env node
// Bug A — clic derecho en modo edición de polígono no borra el vértice.
//
// Prueba, a través del código real de `src/app.js`, tres propiedades del borrado:
//   (a) con 3+ vértices, el borrado elimina exactamente el vértice MÁS CERCANO al
//       píxel (dentro del umbral de 13 px), no el primero en orden de anillo, y
//       conserva el orden de los demás;
//   (b) con un anillo derivado y sin `customRing`, el anillo se materializa igual
//       que en el arrastre, en vez de rechazar con el mensaje falso de mínimo;
//   (c) se guarda una instantánea de undo ANTES de mutar el anillo.
//
// Extrae y evalúa las funciones reales (`findPolygonVertexAtPixel`, el dueño del
// borrado y el bloqueador de captura) con un mapa/estado falsos; no reimplementa la
// lógica. El dueño del borrado es `deletePolygonVertexAtPixel` tras el arreglo; antes
// del arreglo se evalúa la rama muerta de `onMapContextMenu` para que el rojo sea por
// comportamiento y no por ausencia.
//
//   node tools/harness/poly-vertex-check.mjs [src/app.js]
//   git show HEAD:src/app.js | node tools/harness/poly-vertex-check.mjs -
//
// exit 0 verde · exit 1 rojo · exit 2 no se pudo leer el fuente
import fs from "node:fs";
import path from "node:path";

const file = process.argv[2] === "-" ? null : (process.argv[2] || path.join("src", "app.js"));
let src;
try {
  src = file ? fs.readFileSync(file, "utf8") : fs.readFileSync(0, "utf8");
} catch (err) {
  console.error(`no se pudo leer ${file || "stdin"}: ${err.message}`);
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

function extractFn(name) {
  const anchor = src.indexOf(`function ${name}(`);
  if (anchor < 0) return null;
  return sliceBalanced(src, src.indexOf("{", anchor), "{", "}");
}

function extractArrowBody(anchor) {
  const idx = src.indexOf(anchor);
  if (idx < 0) return null;
  return sliceBalanced(src, src.indexOf("{", idx), "{", "}");
}

// Antes del arreglo no existe `deletePolygonVertexAtPixel`: el dueño del borrado era
// la rama muerta dentro de `onMapContextMenu`. Se extrae desde ahí para evaluarla.
function extractLegacyDeleteBlock() {
  const fnAnchor = "const onMapContextMenu = (ev) => {";
  const fnIdx = src.indexOf(fnAnchor);
  if (fnIdx < 0) return null;
  const fnBody = sliceBalanced(src, src.indexOf("{", fnIdx), "{", "}");
  if (!fnBody) return null;
  const marker = 'if (state.cursorMode === "edit-poly") {';
  const markerIdx = fnBody.indexOf(marker);
  if (markerIdx < 0) return null;
  return sliceBalanced(fnBody, fnBody.indexOf("{", markerIdx), "{", "}");
}

const pass = [];
const fail = [];
const check = (name, got, want) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  (ok ? pass : fail).push(`${name} → esperado ${JSON.stringify(want)}, obtenido ${JSON.stringify(got)}`);
};

const findBody = extractFn("findPolygonVertexAtPixel");
if (!findBody) {
  console.log(JSON.stringify({ check: "poly-vertex", pass, fail: ["no se pudo extraer findPolygonVertexAtPixel del fuente"] }, null, 2));
  process.exit(1);
}

const deleteBody = extractFn("deletePolygonVertexAtPixel");
const legacyBody = deleteBody ? null : extractLegacyDeleteBlock();
if (!deleteBody && !legacyBody) {
  console.log(JSON.stringify({ check: "poly-vertex", pass, fail: ["no se pudo extraer ni deletePolygonVertexAtPixel ni la rama de onMapContextMenu"] }, null, 2));
  process.exit(1);
}

const blockBody = extractArrowBody("const blockGnatDuringPoly = (ev) => {");

// --- arnes falso ----------------------------------------------------------
// El chequeo usa coordenadas que ya son píxeles: la proyección es identidad.
const identityMap = {
  getView: () => ({ getProjection: () => ({}) }),
  getPixelFromCoordinate: (c) => c,
};
const identityOl = { proj: { fromLonLat: (c) => c } };

function makeFinder(state, getZoneRingLonLat) {
  return new Function(
    "state", "map", "ol", "getZoneRingLonLat",
    `return ((pixel) => ${findBody});`
  )(state, identityMap, identityOl, getZoneRingLonLat);
}

function driveDelete({ zones, editingZoneId, cursorMode, derivedRing, pixel }) {
  const state = {
    zones: new Map(zones.map(([id, z]) => [id, z])),
    editingZoneId,
    cursorMode,
  };
  const toasts = [];
  const snapshots = [];
  const events = [];
  const prevented = [];

  const getZoneRingLonLat = (zoneId) => {
    const z = state.zones.get(zoneId);
    if (z && Array.isArray(z.customRing) && z.customRing.length >= 3) return z.customRing;
    return derivedRing;
  };

  const finder = makeFinder(state, getZoneRingLonLat);
  const showToast = (msg, isErr) => toasts.push({ msg, isErr: Boolean(isErr) });
  const pushUndoSnapshot = (label) => {
    events.push("snapshot");
    const z = state.zones.get(editingZoneId);
    snapshots.push({ label, ring: z && Array.isArray(z.customRing) ? z.customRing.slice() : null });
  };
  const markDirty = () => events.push("markDirty");
  const rebuildOverlayLayers = () => events.push("rebuild");

  let fn;
  if (deleteBody) {
    fn = new Function(
      "state", "findPolygonVertexAtPixel", "getZoneRingLonLat", "pushUndoSnapshot", "showToast", "markDirty", "rebuildOverlayLayers",
      `return ((pixel) => ${deleteBody});`
    )(state, finder, getZoneRingLonLat, pushUndoSnapshot, showToast, markDirty, rebuildOverlayLayers);
  } else {
    const fakeEv = { preventDefault: () => prevented.push(true) };
    fn = new Function(
      "state", "map", "ol", "findPolygonVertexAtPixel", "getZoneRingLonLat", "pushUndoSnapshot", "showToast", "markDirty", "rebuildOverlayLayers", "ev",
      `return ((pixel) => { ${legacyBody} });`
    )(state, identityMap, identityOl, finder, getZoneRingLonLat, pushUndoSnapshot, showToast, markDirty, rebuildOverlayLayers, fakeEv);
  }

  const result = fn(pixel);
  return { state, toasts, snapshots, events, prevented, result };
}

// --- (a) borra exactamente el vértice más cercano y conserva el orden ----------
// Con [22,0]: el primer vértice dentro de 13 px es idx1 ([30,0], a 8 px), pero el
// más cercano es idx2 ([20,0], a 2 px). El código viejo borra idx1; el correcto, idx2.
const ringA = [[0, 0], [30, 0], [20, 0], [40, 0]];
const rA = driveDelete({
  zones: [["D", { id: "D", customRing: ringA.slice() }]],
  editingZoneId: "D",
  cursorMode: "edit-poly",
  derivedRing: null,
  pixel: [22, 0],
});
check("(a) borra exactamente el vértice más cercano y conserva el orden",
  rA.state.zones.get("D").customRing, [[0, 0], [30, 0], [40, 0]]);
check("(a) confirma el borrado",
  rA.toasts.map((t) => t.msg), ["Vértice eliminado del polígono."]);

// --- (b) anillo derivado sin customRing: materializa, no rechaza ---------------
const derivedB = [[0, 0], [10, 0], [20, 0], [30, 0]];
const rB = driveDelete({
  zones: [["D", { id: "D", customRing: null }]],
  editingZoneId: "D",
  cursorMode: "edit-poly",
  derivedRing: derivedB,
  pixel: [20, 0],
});
check("(b) materializa el anillo derivado en customRing",
  Array.isArray(rB.state.zones.get("D").customRing), true);
check("(b) borra el vértice correcto del anillo materializado",
  rB.state.zones.get("D").customRing, [[0, 0], [10, 0], [30, 0]]);
check("(b) no muestra el rechazo falso de mínimo",
  rB.toasts.some((t) => t.msg === "Un polígono requiere mínimo 3 vértices."), false);

// --- (c) instantánea de undo antes de mutar -----------------------------------
const ringC = [[0, 0], [30, 0], [20, 0], [40, 0]];
const rC = driveDelete({
  zones: [["D", { id: "D", customRing: ringC.slice() }]],
  editingZoneId: "D",
  cursorMode: "edit-poly",
  derivedRing: null,
  pixel: [22, 0],
});
check("(c) guarda una instantánea antes de mutar", rC.snapshots.length, 1);
check("(c) la instantánea captura el anillo pre-mutación", rC.snapshots[0]?.ring, ringC);
check("(c) el snapshot ocurre antes que la reconstrucción",
  rC.events.indexOf("snapshot") >= 0 && rC.events.indexOf("snapshot") < rC.events.indexOf("rebuild"), true);

// --- el bloqueador de captura delega en el único dueño -------------------------
if (blockBody) {
  const block = new Function(
    "state", "map", "deletePolygonVertexAtPixel",
    `return ((ev) => ${blockBody});`
  );
  const fakeEv = () => ({
    type: "contextmenu",
    preventDefault: () => preventedCount++,
    stopPropagation: () => {},
    stopImmediatePropagation: () => {},
  });
  const fakeMap = { getEventPixel: () => [22, 0] };

  let delegateCalls = 0;
  let preventedCount = 0;
  block({ cursorMode: "edit-poly" }, fakeMap, () => { delegateCalls++; })(fakeEv());
  check("bloqueador: en edit-poly delega el contextmenu al dueño único", delegateCalls, 1);
  check("bloqueador: mantiene preventDefault para suprimir el menú del host", preventedCount, 1);

  delegateCalls = 0;
  block({ cursorMode: "nav" }, fakeMap, () => { delegateCalls++; })(fakeEv());
  check("bloqueador: en nav no borra vértices", delegateCalls, 0);
} else {
  fail.push("no se pudo extraer blockGnatDuringPoly del fuente");
}

console.log(JSON.stringify({ check: "poly-vertex", file: file || "stdin", pass, fail }, null, 2));
process.exit(fail.length ? 1 : 0);
