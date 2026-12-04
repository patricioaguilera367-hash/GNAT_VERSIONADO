#!/usr/bin/env node
// R27 · S3: toda capa (popover, menú, ventana, Vista tabla, formulario flotante) pasa por la pila canónica de app.js
// (openLayer / closeLayer / closeTopLayer / closeAllLayers). Este chequeo recorre el fuente y falla si reaparece un cierre o
// un Escape fuera de ella, o un stopPropagation de mousedown/pointerdown que esconda el clic afuera:
//   1. no existen más `activePopover`, `lastMouseDownTarget`, `popoverAnchor`, `popoverKey` (el mecanismo viejo);
//   2. un popover se quita sólo dentro de showPopoverAt (la función `close` de su capa);
//   3. la ventana se muestra/oculta/vacía sólo dentro de openModalLayer, hideModal y closeModal;
//   4. «Escape» aparece sólo dentro de onEscapeKey, el único manejador de teclado de Esc;
//   5. hay UN solo mousedown en el documento (el clic afuera) y closeTopLayer sólo lo llaman Esc y ese clic;
//   6. ningún mousedown/pointerdown de elementos de la interfaz (cajón, Vista tabla) hace stopPropagation (el visor del
//      mapa, `viewportEl`, queda fuera: bloquea los eventos de GNAT durante el modo polígono, no es la interfaz).
//
//   node tools/harness/ui-layers-static-check.mjs [raíz o build]     (por defecto: .)
//
// exit 0 verde · exit 1 rojo · exit 2 no se pudo leer el fuente
import fs from "node:fs";
import path from "node:path";

const dir = process.argv[2] || ".";
const file = path.join(dir, "src", "app.js");
let src;
try {
  src = fs.readFileSync(file, "utf8");
} catch (err) {
  console.log(JSON.stringify({ ok: false, check: "ui-layers-static", fail: [`no se pudo leer ${file}: ${err.message}`] }, null, 2));
  process.exit(2);
}

// Copia del fuente con comentarios y literales de texto en blanco (misma longitud y mismos saltos de línea): sirve para
// emparejar llaves y paréntesis sin que las comillas de un comentario o una cadena lo confundan. Las plantillas con
// ${...} se recorren recursivamente (adentro hay código, y puede haber otras plantillas).
const SPACE = /\s/;
const REGEX_PREV = /[(,=:[!&|?{};]/;
function mask(text) {
  const out = text.split("");
  const blank = (a, b) => { for (let k = a; k < b; k += 1) if (out[k] !== "\n" && out[k] !== "\r") out[k] = " "; };
  const prevSignificant = (i) => { let k = i - 1; while (k >= 0 && SPACE.test(text[k])) k -= 1; return k >= 0 ? text[k] : "("; };
  // Recorre código desde i hasta el final (o hasta la llave que cierra un ${...}); devuelve el índice donde terminó.
  function scanCode(start, inInterpolation) {
    let i = start;
    let depth = 0;
    while (i < text.length) {
      const c = text[i];
      const n = text[i + 1];
      if (c === "/" && n === "/") { let j = i; while (j < text.length && text[j] !== "\n") j += 1; blank(i, j); i = j; continue; }
      if (c === "/" && n === "*") { const j = text.indexOf("*/", i + 2); const e = j < 0 ? text.length : j + 2; blank(i, e); i = e; continue; }
      if (c === "/" && REGEX_PREV.test(prevSignificant(i))) {
        let j = i + 1; let inClass = false;
        while (j < text.length && text[j] !== "\n" && (text[j] !== "/" || inClass)) { if (text[j] === "\\") j += 1; else if (text[j] === "[") inClass = true; else if (text[j] === "]") inClass = false; j += 1; }
        blank(i + 1, j); i = j + 1; continue;
      }
      if (c === '"' || c === "'") {
        let j = i + 1;
        while (j < text.length && text[j] !== c && text[j] !== "\n") { if (text[j] === "\\") j += 1; j += 1; }
        blank(i + 1, j); i = j + 1; continue;
      }
      if (c === "`") {
        let j = i + 1;
        while (j < text.length && text[j] !== "`") {
          if (text[j] === "\\") { blank(j, j + 2); j += 2; continue; }
          if (text[j] === "$" && text[j + 1] === "{") { blank(j, j + 2); j = scanCode(j + 2, true); continue; }
          blank(j, j + 1); j += 1;
        }
        i = j + 1; continue;
      }
      if (inInterpolation) {
        if (c === "{") depth += 1;
        else if (c === "}") { if (depth === 0) { return i + 1; } depth -= 1; }
      }
      i += 1;
    }
    return i;
  }
  scanCode(0, false);
  return out.join("");
}
const code = mask(src);

// Rango [inicio, fin) del cuerpo de una función declarada por nombre (function nombre(...) { } o const nombre = (...) => { }).
function bodyRange(name) {
  const re = new RegExp(`(?:function\\s+${name}\\s*\\(|const\\s+${name}\\s*=)`);
  const m = re.exec(code);
  if (!m) return null;
  // La llave del cuerpo es la que sigue al paréntesis de cierre de los parámetros (un `opts = {}` no cuenta).
  const tail = /\)\s*(?:=>\s*)?\{/.exec(code.slice(m.index));
  if (!tail) return null;
  const open = m.index + tail.index + tail[0].length - 1;
  let depth = 0;
  for (let k = open; k < code.length; k += 1) {
    if (code[k] === "{") depth += 1;
    else if (code[k] === "}") { depth -= 1; if (depth === 0) return [m.index, k + 1]; }
  }
  return null;
}
const lineOf = (idx) => src.slice(0, idx).split("\n").length;
const inside = (idx, names) => names.some((n) => { const r = bodyRange(n); return r && idx >= r[0] && idx < r[1]; });
const allMatches = (re, text = code) => [...text.matchAll(re.global ? re : new RegExp(re.source, re.flags + "g"))].map((m) => m.index);

const fail = [];

// 1. el mecanismo viejo no vuelve
for (const name of ["activePopover", "lastMouseDownTarget", "popoverAnchor", "popoverKey"]) {
  for (const idx of allMatches(new RegExp(`\\b${name}\\b`))) fail.push(`línea ${lineOf(idx)}: «${name}» (mecanismo anterior de popovers) fuera de la pila de capas`);
}

// 2. un popover sólo se quita dentro de showPopoverAt
for (const idx of allMatches(/\bpop\.remove\(\)/g)) {
  if (!inside(idx, ["showPopoverAt"])) fail.push(`línea ${lineOf(idx)}: pop.remove() fuera de showPopoverAt; usá closePopover()/closeAllLayers("popover")`);
}
for (const idx of allMatches(/querySelectorAll?\(\s*["'`]\.popover["'`]\s*\)[^;]*\.remove\(\)/g, src)) {
  fail.push(`línea ${lineOf(idx)}: se quitan popovers del DOM sin pasar por la pila de capas`);
}

// 3. la ventana: mostrar, ocultar y vaciar sólo en las funciones canónicas
for (const re of [/modalBackdrop\.classList\.add\(\s*"hidden"\s*\)/g, /modalBackdrop\.classList\.remove\(\s*"hidden"\s*\)/g, /modalBackdrop\.replaceChildren\(/g]) {
  const src2 = src;
  for (const idx of allMatches(re, src2)) {
    if (!inside(idx, ["openModalLayer", "hideModal"])) fail.push(`línea ${lineOf(idx)}: la ventana se muestra/oculta/vacía fuera de openModalLayer/hideModal/closeModal`);
  }
}

// 4. Escape sólo en onEscapeKey (se busca en el fuente real: la máscara borra las cadenas)
for (const idx of allMatches(/["']Escape["']|["']Esc["']|keyCode\s*={2,3}\s*27|which\s*={2,3}\s*27/g, src)) {
  if (!inside(idx, ["onEscapeKey"])) fail.push(`línea ${lineOf(idx)}: manejo de Escape fuera de onEscapeKey (la pila de capas es la única dueña de Esc)`);
}

// 5. un solo mousedown de documento; closeTopLayer sólo desde Esc y desde el clic afuera
const docMouse = allMatches(/\b(?:doc|document)\.addEventListener\(\s*["']mousedown["']/g, src);
if (docMouse.length !== 1) fail.push(`hay ${docMouse.length} listeners de mousedown en el documento (debe haber exactamente 1: el clic afuera)`);
for (const idx of allMatches(/\bcloseTopLayer\(/g)) {
  if (!inside(idx, ["onEscapeKey", "onOutsidePointerDown", "closeTopLayer"])) fail.push(`línea ${lineOf(idx)}: closeTopLayer() fuera de Esc y del clic afuera`);
}

// 6. ningún mousedown/pointerdown de la interfaz hace stopPropagation
const handlerRe = /([\w$.?]+)\.(?:onmousedown|onpointerdown)\s*=|([\w$.?]+)\.addEventListener\(\s*["'](?:mousedown|pointerdown)["']/g;
for (const m of src.matchAll(handlerRe)) {
  const receiver = (m[1] || m[2] || "").replace(/\?/g, "");
  if (receiver === "viewportEl") continue; // el visor del mapa: no es el cajón ni la Vista tabla
  let depth = 0;
  let end = code.length;
  for (let k = m.index; k < code.length; k += 1) {
    const c = code[k];
    if (c === "(" || c === "{" || c === "[") depth += 1;
    else if (c === ")" || c === "}" || c === "]") depth -= 1;
    else if (c === ";" && depth <= 0) { end = k; break; }
  }
  if (/\bstop(?:Immediate)?Propagation\b/.test(code.slice(m.index, end))) {
    fail.push(`línea ${lineOf(m.index)}: el mousedown/pointerdown de «${receiver}» hace stopPropagation (esconde el clic afuera)`);
  }
}

console.log(JSON.stringify({ ok: fail.length === 0, check: "ui-layers-static", fail }, null, 2));
process.exit(fail.length ? 1 : 0);
