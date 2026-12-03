// R21·C1 — «Sin color»: borrar el color personalizado de TODA la selección, con deshacer.
//
// Pedido del humano: «en color falta uno para "limpiar" osea dejar sin color alguno es decir
// para borrar cualquier color personalizado es decir reestablecer».
//
// De comportamiento: extrae `openColorPickerPopover` y `assignCustomColorToIndices` de
// src/app.js y `getPointColor` de src/table-core.js y los corre con un DOM y un estado falsos.
// Correr contra una versión anterior tiene que dar ROJO (por aserciones, no por crash).
//
//   node tools/harness/clear-color-check.mjs <dir con src/>
//
// exit 0 todo verde · exit 1 alguna falla · exit 2 no se pudo leer el fuente
import fs from "node:fs";
import path from "node:path";

const dir = process.argv[2];
if (!dir) {
  console.error("uso: node tools/harness/clear-color-check.mjs <dir con src/>");
  process.exit(2);
}
let app, core;
try {
  app = fs.readFileSync(path.join(dir, "src", "app.js"), "utf8");
  core = fs.readFileSync(path.join(dir, "src", "table-core.js"), "utf8");
} catch (err) {
  console.error(`no se pudo leer el fuente: ${err.message}`);
  process.exit(2);
}

const sliceBalanced = (source, start, open, close) => {
  let depth = 0;
  for (let i = start; i < source.length; i++) {
    if (source[i] === open) depth++;
    else if (source[i] === close && --depth === 0) return source.slice(start, i + 1);
  }
  return null;
};
const fnSource = (source, header) => {
  const at = source.indexOf(header);
  if (at < 0) return null;
  const open = source.indexOf("{", source.indexOf(")", at));
  return sliceBalanced(source, open, "{", "}");
};

const pass = [];
const fail = [];
const check = (name, ok, detail = "") => (ok ? pass : fail).push(ok ? name : `${name} ${detail}`.trim());

// --- fakes ------------------------------------------------------------------
const makeEl = (tag, cls, text, parent) => {
  const e = { tag, cls: cls || "", text: text || "", children: [], style: {}, attrs: {}, title: "" };
  e.setAttribute = (k, v) => { e.attrs[k] = v; };
  if (parent) parent.children.push(e);
  return e;
};
const walk = (e, out = []) => { out.push(e); e.children.forEach((c) => walk(c, out)); return out; };

// --- 1) el selector ofrece «Sin color» ----------------------------------------
const pickerBody = fnSource(app, "function openColorPickerPopover(");
const assignBody = fnSource(app, "function assignCustomColorToIndices(");
if (!pickerBody || !assignBody) {
  console.error("ROJO: no se encontró openColorPickerPopover o assignCustomColorToIndices.");
  process.exit(1);
}

const buildPicker = (allowReset) => {
  const picked = [];
  let closed = 0;
  let root = null;
  const showPopoverAt = (x, y, builder) => { root = makeEl("div", "popover"); builder(root); };
  const factory = new Function(
    "el", "showPopoverAt", "closePopover", "state", "HIGH_CONTRAST_PALETTE", "isHex", "rememberRecentColor", "labelBtn",
    `let popoverAnchor = null; return function openColorPickerPopover(anchorEl, currentColor, onPick, anchorAbove = false, allowReset = false) ${pickerBody};`
  );
  const open = factory(
    makeEl, showPopoverAt, () => { closed++; }, { recentColors: [] }, ["#111111", "#222222"],
    (v) => /^#[0-9a-fA-F]{6}$/.test(String(v)), () => {},
    // R25·S5: los swatches se rotulan con labelBtn (dueño: app.js); acá se inyecta con su mismo contrato (title + aria-label).
    (b, t) => { b.title = t; b.setAttribute("aria-label", t); return b; }
  );
  open({ getBoundingClientRect: () => ({ left: 0, right: 0, top: 0 }) }, "#00C853", (c, live) => picked.push([c, !!live]), false, allowReset);
  return { root, picked, closed: () => closed };
};

const withReset = buildPicker(true);
const noColorEl = walk(withReset.root).find((e) => /sin color/i.test(`${e.text} ${e.title} ${e.attrs["aria-label"] || ""}`));
check("el selector con allowReset ofrece un control «Sin color»", Boolean(noColorEl));
if (noColorEl) {
  const sq = walk(noColorEl).find((e) => /swatch/.test(e.cls));
  check("«Sin color» muestra un cuadro (swatch) propio", Boolean(sq));
  noColorEl.onclick?.();
  check("«Sin color» entrega onPick('') y cierra el selector",
    withReset.picked.length === 1 && withReset.picked[0][0] === "" && withReset.closed() === 1,
    `picked=${JSON.stringify(withReset.picked)} closed=${withReset.closed()}`);
}
const noReset = buildPicker(false);
check("sin allowReset no hay «Sin color» (zonas y supervisores conservan su color)",
  !walk(noReset.root).some((e) => /sin color/i.test(`${e.text} ${e.title}`)));

// arrastrar el selector de color nativo no apila un deshacer por cada movimiento
const live = buildPicker(true);
const inputEl = walk(live.root).find((e) => e.tag === "input");
if (inputEl?.oninput) {
  inputEl.value = "#112233"; inputEl.oninput();
  inputEl.value = "#223344"; inputEl.oninput();
  check("oninput: el primer cambio es un gesto nuevo y los siguientes son continuación",
    live.picked.length === 2 && live.picked[0][1] === false && live.picked[1][1] === true,
    `picked=${JSON.stringify(live.picked)}`);
} else check("el selector tiene un input de color con oninput", false);

// --- 2) borrar color de toda la selección, con deshacer -------------------------
const makeFeat = (colorPersonalizado) => {
  const props = { colorPersonalizado };
  return { set: (k, v) => { props[k] = v; }, get: (k) => props[k] };
};
const buildAssign = () => {
  const calls = { undo: [], dirty: 0, refresh: 0 };
  const state = { points: [makeFeat("#FF0000"), makeFeat("#00FF00"), makeFeat("#0000FF"), makeFeat("")] };
  const factory = new Function(
    "state", "pushUndoSnapshot", "markDirty", "refreshAll", "WeakMapCtor",
    `let styleCache = new WeakMapCtor(); return function assignCustomColorToIndices(indices, hexColor, live = false) ${assignBody};`
  );
  const fn = factory(state, (l) => calls.undo.push(l), () => { calls.dirty++; }, () => { calls.refresh++; }, WeakMap);
  return { fn, state, calls };
};
{
  const { fn, state, calls } = buildAssign();
  fn([0, 1, 3], "");
  check("limpiar borra el color de TODA la selección",
    state.points[0].get("colorPersonalizado") === "" && state.points[1].get("colorPersonalizado") === "" &&
    state.points[3].get("colorPersonalizado") === "");
  check("limpiar no toca lo que no está seleccionado", state.points[2].get("colorPersonalizado") === "#0000FF");
  check("limpiar entra en el deshacer (una sola vez)", calls.undo.length === 1, `undo=${JSON.stringify(calls.undo)}`);
  check("limpiar marca sucio y refresca", calls.dirty === 1 && calls.refresh === 1);
}
{
  const { fn, calls } = buildAssign();
  fn([0], "#123456");
  check("asignar un color también entra en el deshacer", calls.undo.length === 1, `undo=${JSON.stringify(calls.undo)}`);
  fn([0], "#223344", true);
  check("la continuación de un arrastre no apila otro deshacer", calls.undo.length === 1, `undo=${JSON.stringify(calls.undo)}`);
  const none = buildAssign();
  none.fn([], "");
  check("selección vacía no deja un deshacer vacío", none.calls.undo.length === 0);
}

// --- 3) en modo «propio» el punto vuelve al color por defecto -------------------
{
  const gpBody = fnSource(core, "const getPointColor = (f)");
  const getPointColor = new Function(
    "state", "isHex", "UNASSIGNED_ZONE_COLOR", "OPENING_COLOR", "getPointZoneIds", "HIGH_CONTRAST_PALETTE", "getSupId",
    `return (f) => ${gpBody};`
  );
  const isHex = (v) => typeof v === "string" && /^#[0-9a-fA-F]{6}$/.test(v);
  const gp = (f) => getPointColor({ colorBy: "propio" }, isHex, "#94A3B8", "#DC2626", () => [], [], () => "default")(f);
  const f = makeFeat("#FF0000");
  check("propio: con color personalizado se ve ese color", gp(f) === "#FF0000");
  f.set("colorPersonalizado", "");
  check("propio: tras limpiar vuelve al color por defecto del modo", gp(f) === "#94A3B8");
}

console.log(JSON.stringify({ check: "clear-color R21·C1", build: dir, pass, fail }, null, 2));
process.exit(fail.length ? 1 : 0);
