#!/usr/bin/env node
// Shift+clic arma el rango sobre el orden que el humano VE (tabla ordenada y filtrada), no sobre el orden
// en que se cargaron los puntos. Defecto real: al renumerar el 29 y el 30 (o cargar un punto al final) el
// rango «hasta el penúltimo» arrastraba también el último, porque el rango se tomaba del orden de carga.
// Además Esc deshace la selección por capas: capa superior → modo del mapa → casillas → selección suave.
//
//   node tools/harness/range-select-check.mjs .
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";

const root = path.resolve(process.argv[2] || ".");
const read = (rel) => fs.readFileSync(path.join(root, rel), "utf8");
const fail = [];
const ok = (cond, msg) => { if (!cond) fail.push(msg); };

const ctx = vm.createContext({ console });
ctx.window = ctx; ctx.globalThis = ctx;
vm.runInContext(read("src/catalogs.js") + "\n;\n" + read("src/table-core.js"), ctx, { filename: "table-core.js" });
const TC = ctx.window.__C_TABLE_CORE || {};
const rangeBetween = TC.rangeBetween;
ok(typeof rangeBetween === "function", "table-core no exporta rangeBetween");
if (typeof rangeBetween === "function") {
  // Orden de carga (índices 0..5) vs orden visible tras renumerar: el punto 5 (añadido al final) se ve 3.º.
  const visible = [0, 1, 5, 2, 3, 4];
  ok(JSON.stringify(rangeBetween(visible, 0, 2)) === "[0,1,5,2]", "rango visible 0→2 debe seguir el orden visible: " + JSON.stringify(rangeBetween(visible, 0, 2)));
  ok(JSON.stringify(rangeBetween(visible, 3, 1)) === "[1,5,2,3]", "rango invertido (ancla después del objetivo)");
  ok(JSON.stringify(rangeBetween([0, 1, 2], 1, 1)) === "[1]", "ancla igual al objetivo = un solo punto");
  ok(rangeBetween([0, 1, 2], 9, 1) === null, "ancla fuera de lo visible → null (el llamador alterna la casilla)");
}

const app = read("src/app.js");
const body = (name) => { const i = app.indexOf(name); return i < 0 ? "" : app.slice(i, i + 2600); };
const click = body("function onPointRowClick(idx, ev)");
ok(/rangeBetween\(/.test(click), "onPointRowClick no usa rangeBetween");
ok(/sortPoints\(getFilteredPoints\(\)\)/.test(click), "onPointRowClick no ordena por el orden visible (sortPoints)");
ok(!/for \(let k = Math\.min\(a, b\)/.test(click), "queda el bucle de rango sobre el orden de carga");

const esc = body("const onEscapeKey = (ev) => {");
ok(/state\.focused = -1/.test(esc), "Esc no quita la selección suave (state.focused = -1)");
ok(/state\.selected\.size > 0/.test(esc) && esc.indexOf("state.selected.size > 0") < esc.indexOf("state.focused = -1"), "Esc debe quitar primero las casillas y después la selección suave");
ok(/isTypingEvent\(ev\)/.test(esc), "Esc dentro de una caja de texto no debe tocar la selección");

console.log(JSON.stringify({ check: "range-select", fail }, null, 2));
process.exit(fail.length ? 1 : 0);
