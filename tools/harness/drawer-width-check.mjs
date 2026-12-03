// R21·C2 — esquina y ancho del panel de la tabla.
//
// Pedido del humano: «la esquina de agrandar o compactar no se ve» · «la vista compacta no se
// autoajusta osea tampoco tiene limite si te fijas la puedo extender libremente eso rompe la
// logica de compacto» · «al regresar a vista normal de tabla, deberia regresar al valor nominal
// estandar que define la app como punto inicial».
//
// El ancho se decide en UNA función pura (`drawerWidthFor`, src/table-core.js) que se prueba
// con valores; lo que no se puede ejecutar sin navegador (CSS de la agarradera, cableado del
// doble clic) se verifica sobre el fuente. Correr contra una versión anterior tiene que dar
// ROJO por aserciones.
//
//   node tools/harness/drawer-width-check.mjs <dir con src/>
//
// exit 0 todo verde · exit 1 alguna falla · exit 2 no se pudo leer el fuente
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";

const dir = process.argv[2];
if (!dir) {
  console.error("uso: node tools/harness/drawer-width-check.mjs <dir con src/>");
  process.exit(2);
}
const read = (f) => fs.readFileSync(path.join(dir, "src", f), "utf8");
let app, core, styles;
try {
  app = read("app.js");
  core = read("table-core.js");
  styles = read("styles.js");
} catch (err) {
  console.error(`no se pudo leer el fuente: ${err.message}`);
  process.exit(2);
}

const pass = [];
const fail = [];
const check = (name, ok, detail = "") => (ok ? pass : fail).push(ok ? name : `${name} ${detail}`.trim());

const sliceBalanced = (source, start, open, close) => {
  let depth = 0;
  for (let i = start; i < source.length; i++) {
    if (source[i] === open) depth++;
    else if (source[i] === close && --depth === 0) return source.slice(start, i + 1);
  }
  return null;
};
const bodyAfter = (source, header) => {
  const at = source.indexOf(header);
  if (at < 0) return null;
  return sliceBalanced(source, source.indexOf("{", at + header.length - 1), "{", "}");
};

// --- 1) función pura de ancho ---------------------------------------------------
const ctx = vm.createContext({ console });
ctx.window = ctx;
vm.runInContext(core, ctx);
const API = ctx.window.__C_TABLE_CORE || {};
const fn = API.drawerWidthFor;
const NOMINAL = 348;
const COMPACT = 294;
check("table-core expone drawerWidthFor", typeof fn === "function");
check("table-core expone el mínimo del panel (PANEL_MIN_WIDTH)", Number.isFinite(API.PANEL_MIN_WIDTH) && API.PANEL_MIN_WIDTH >= 200);
if (typeof fn === "function") {
  const w = (o) => fn({ compact: false, compactWidth: COMPACT, draggedWidth: null, viewportWidth: 1600, nominal: NOMINAL, ...o });
  const MIN = API.PANEL_MIN_WIDTH;
  check("normal sin arrastre: ancho nominal", w({}) === NOMINAL, `obtenido ${w({})}`);
  check("normal arrastrado: respeta el ancho arrastrado", w({ draggedWidth: 700 }) === 700, `obtenido ${w({ draggedWidth: 700 })}`);
  check("normal arrastrado por debajo del mínimo: se sube al mínimo", w({ draggedWidth: 50 }) === MIN, `obtenido ${w({ draggedWidth: 50 })}`);
  check("normal arrastrado por encima del máximo: se baja a viewport-40", w({ draggedWidth: 9999 }) === 1560, `obtenido ${w({ draggedWidth: 9999 })}`);
  check("ventana chica: el nominal se clampa al viewport", w({ viewportWidth: 380 }) === 340, `obtenido ${w({ viewportWidth: 380 })}`);
  check("ventana diminuta: el mínimo gana al máximo", w({ viewportWidth: 200 }) === MIN, `obtenido ${w({ viewportWidth: 200 })}`);
  check("compacta: ancho fijo ajustado a N° y Código", w({ compact: true }) === COMPACT, `obtenido ${w({ compact: true })}`);
  check("compacta: un ancho arrastrado se respeta (hay redimensionado libre)",
    w({ compact: true, draggedWidth: 500 }) === 500, `obtenido ${w({ compact: true, draggedWidth: 500 })}`);
  check("compacta: sigue sin pasar el máximo (viewport-40) en ventana chica", w({ compact: true, viewportWidth: 320 }) === 280, `obtenido ${w({ compact: true, viewportWidth: 320 })}`);
  // volver a normal: lo arrastrado antes de compactar se descarta (draggedWidth = null)
  check("compacta → normal sin arrastre vuelve al nominal", w({ compact: false, draggedWidth: null }) === NOMINAL);
}

// --- 2) un solo dueño de los números ---------------------------------------------
check("app.js no repite el mínimo 260 del panel", !/Math\.max\(260/.test(app), "queda Math.max(260, ...) en app.js");
check("app.js no repite el margen del viewport (innerWidth - 40)", !/innerWidth - 40/.test(app), "queda innerWidth - 40 en app.js");
check("app.js calcula el ancho con drawerWidthFor", /__C_TABLE_CORE\.drawerWidthFor|drawerWidthFor\(/.test(app));
check("app.js no repite el ancho nominal literal", !/\b348\b/.test(app));

// --- 3) la agarradera --------------------------------------------------------------
const rule = (src, sel) => {
  const i = src.indexOf(`${sel} {`);
  if (i < 0) return null;
  return src.slice(i, src.indexOf("}", i) + 1);
};
const grip = rule(styles, ".table-grip");
check("existe la regla .table-grip", Boolean(grip));
if (grip) {
  // R23·T23a: la esquina clásica de abajo a la izquierda, 14×14, sin barra de borde.
  check("la agarradera es un cuadrado de 14×14", /width:\s*14px/.test(grip) && /height:\s*14px/.test(grip));
  check("la agarradera NO es una barra de borde (sin top:0)", !/top:\s*0/.test(grip));
  // R23·T23e (corregido): la esquina vive abajo a la izquierda DENTRO de la tabla, y la barra de
  // desplazamiento horizontal arranca a su derecha (margen del track); no hay franja vacía.
  check("la agarradera es absoluta abajo a la izquierda", /position:\s*absolute/.test(grip) && /left:\s*2px/.test(grip) && /bottom:\s*2px/.test(grip));
  const track = rule(styles, ".table-wrap::-webkit-scrollbar-track:horizontal");
  check("la barra de desplazamiento arranca después de la esquina (margin-left ≥ 16px)", Boolean(track) && Number((track.match(/margin-left:\s*(\d+)px/) || [])[1]) >= 16);
  check("no hay franja .table-foot", !/table-foot/.test(styles) && !/tableFoot/.test(app));
  check("la esquina está en el contenedor de la tabla (.table-host)", app.includes('el("div", "table-grip", null, tableHost)') && Boolean(rule(styles, ".table-host")));
  check("cursor nesw-resize (diagonal)", /cursor:\s*nesw-resize/.test(grip));
  check("trama diagonal de la esquina", /repeating-linear-gradient\(45deg/.test(grip));
}
check("no quedan ::before/::after de la barra", !/\.table-grip::(before|after)/.test(styles));
check("app.js no bloquea el arrastre en compacta", !/if \(state\.compactTable\) return;/.test(app) && !/tableGrip\.hidden = on/.test(app));
check("la agarradera se resalta al pasar el mouse", /\.table-grip:hover[^{]*\{[^}]*opacity/.test(styles));
check("el cajón sigue usando PANEL_WIDTH (un dueño)", /width: ' \+ PANEL_WIDTH \+ 'px/.test(styles));

// --- 4) cableado --------------------------------------------------------------------
const down = bodyAfter(app, "tableGrip.onpointerdown = (ev) => {");
check("arrastrar la agarradera funciona también en compacta", Boolean(down) && !/if \(state\.compactTable\) return;/.test(down));
const dbl = bodyAfter(app, "tableGrip.ondblclick = (ev) => {");
check("doble clic de la agarradera alterna la vista compacta (R23·T23a)",
  Boolean(dbl) && /setCompactTable\(!state\.compactTable\)/.test(dbl), dbl ? "" : "sin ondblclick");
check("el doble clic ya no restablece el ancho estándar ni avisa", Boolean(dbl) && !/Ancho estándar/.test(dbl) && !/drawerWidth = null/.test(dbl));
check("el tooltip de la agarradera anuncia arrastrar y doble clic compacta",
  app.includes("Arrastrar para ensanchar · doble clic: vista compacta"));
check("la vista compacta tiene un control visible propio", /btnCompact/.test(app) && /setCompactTable\(/.test(app));

const setBody = bodyAfter(app, "const setCompactTable = (on) => {");
check("existe setCompactTable", Boolean(setBody));
if (setBody) {
  const state = { compactTable: false, drawerWidth: 777 };
  const calls = [];
  const run = new Function("state", "applyDrawerWidth", "refreshAll", "showToast", "btnCompact", "tableGrip",
    `return (on) => ${setBody};`)(
    state, () => calls.push("apply"), () => calls.push("refresh"), () => calls.push("toast"),
    { classList: { toggle() {} }, setAttribute() {}, title: "" }, { hidden: false });
  run(true);
  check("pasar a compacta descarta el ancho arrastrado", state.compactTable === true && state.drawerWidth === null);
  state.drawerWidth = 640; // (no debería poder arrastrarse, pero si quedó algo)
  run(false);
  check("volver a normal descarta el último ancho: queda el nominal", state.compactTable === false && state.drawerWidth === null);
  check("el cambio reaplica el ancho y refresca", calls.includes("apply") && calls.includes("refresh"));
}

console.log(JSON.stringify({ check: "drawer-width R21·C2 + R23·T23a", build: dir, pass, fail }, null, 2));
process.exit(fail.length ? 1 : 0);
