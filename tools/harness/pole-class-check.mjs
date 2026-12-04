#!/usr/bin/env node
// El detector de poste bajo un clic (inspectPoleNeighborhoodInGnat) y la clasificación de la precarga
// dependen de POLE_CLASS_REGEX. GNAT nombra el tipo del poste en plural y con abreviatura:
// «Postes c.a. 10 m 350 Kg/Rup cte. comun con BT». Con `\bposte\b` y `c\.a\.\b` esa clase nunca
// coincidía y el diálogo «Nuevo elemento» decía «Sin poste detectado» sobre un poste que existe.
//
//   node tools/harness/pole-class-check.mjs .
import fs from "node:fs";
import path from "node:path";

const root = path.resolve(process.argv[2] || ".");
const app = fs.readFileSync(path.join(root, "src", "app.js"), "utf8");
const m = /const POLE_CLASS_REGEX = (\/.*\/[a-z]*);/.exec(app);
const fail = [];
if (!m) { console.error("no se encontró POLE_CLASS_REGEX en src/app.js"); process.exit(2); }
const RX = new Function(`return ${m[1]};`)();
const yes = [
  "Postes c.a. 10 m 350 Kg/Rup cte. comun con BT",       // la clase real que fallaba (plural + c.a.)
  "Poste de hormigón 12 m",                              // comportamiento anterior: singular
  "Nodo estructura BT",                                  // comportamiento anterior: estructura
  "Torre de alta tensión",                               // comportamiento anterior
  "Apoyo de retención",                                  // comportamiento anterior
];
const no = [
  "Tirante de B.T. rural normal Terceros",               // un tirante no es un poste
  "Alambre Cu Du Des 4 AWG 1-fas BT",                    // un cable tampoco
  "Postedades de la zona",                               // sin falsos positivos por prefijo
];
for (const t of yes) if (!RX.test(t)) fail.push(`debería ser poste: «${t}»`);
for (const t of no) if (RX.test(t)) fail.push(`no debería ser poste: «${t}»`);
console.log(JSON.stringify({ check: "pole-class", fail }, null, 2));
process.exit(fail.length ? 1 : 0);
