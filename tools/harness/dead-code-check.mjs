#!/usr/bin/env node
// R9: código muerto fuera de src/app.js y color de la zona D distinguible de las aperturas.
//
// Falla si en src/app.js aparece:
//   - `startPlaceMissingCodesQueue` ni `openAtlasPdfModal` (funciones sin llamador), ni
//   - `filterZones` (estado «legacy» que nunca recibía `.add`), o si
//   - el color de la zona D (en cualquiera de sus sitios) es igual a OPENING_COLOR.
//
//   node tools/harness/dead-code-check.mjs [raíz o build]     (por defecto: .)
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
  console.log(JSON.stringify({ ok: false, check: "dead-code", fail: [`no se pudo leer ${file}: ${err.message}`] }, null, 2));
  process.exit(2);
}

const fail = [];
for (const name of ["startPlaceMissingCodesQueue", "openAtlasPdfModal", "filterZones"]) {
  if (src.includes(name)) fail.push(`código muerto presente: ${name}`);
}

// Resuelve un valor de color: literal "#RRGGBB" o nombre de constante `const NAME = "#RRGGBB"`.
const resolve = (tok) => {
  tok = tok.trim();
  const lit = tok.match(/^["'](#[0-9a-fA-F]{6})["']$/);
  if (lit) return lit[1].toUpperCase();
  const decl = src.match(new RegExp("const " + tok + " = [\"'](#[0-9a-fA-F]{6})[\"']"));
  return decl ? decl[1].toUpperCase() : null;
};

const opening = resolve("OPENING_COLOR");
if (!opening) fail.push("no se pudo resolver OPENING_COLOR");

const zoneD = [];
for (const m of src.matchAll(/id:\s*"D"[^}]*?color:\s*([^,}]+)/g)) zoneD.push(m[1]);
for (const m of src.matchAll(/z\.id\s*===\s*"D"\)\s*\{\s*z\.color\s*=\s*([^;]+);/g)) zoneD.push(m[1]);
if (!zoneD.length) fail.push("no se encontró el color de la zona D");
for (const tok of zoneD) {
  const c = resolve(tok);
  if (!c) fail.push(`color de zona D no resoluble: ${tok.trim()}`);
  else if (c === opening) fail.push(`zona D (${tok.trim()} = ${c}) empata con OPENING_COLOR (${opening})`);
}

console.log(JSON.stringify({ ok: fail.length === 0, check: "dead-code", fail }, null, 2));
process.exit(fail.length ? 1 : 0);
