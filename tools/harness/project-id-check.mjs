// R6.6 — El identificador de proyecto no colisiona. `state.projectId = "proj-" +
// Date.now()` repite id si dos proyectos se crean en el mismo milisegundo, y ese id es
// el que nombra el backup de R6.2: la colisión vuelve por la puerta de atrás.
//
// El chequeo extrae `newProjectId` del fuente real y lo evalúa con un reloj inyectado,
// no mide `Date.now()` indirectamente: dos llamadas con el mismo valor de reloj tienen
// que dar ids distintos sin cambiar el esquema `proj-<ms>`.
//
//   node tools/harness/project-id-check.mjs [src/app.js | -]
//
// exit 0 verde · exit 1 rojo · exit 2 no se pudo leer el fuente
import fs from "node:fs";
import path from "node:path";

// `-` lee el fuente por stdin, para correr el chequeo contra `git show` (rojo contra el
// fuente anterior) sin escribir un archivo temporal.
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
  const body = sliceBalanced(src, src.indexOf("{", anchor), "{", "}");
  return body;
}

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
const notEq = (name, fn, avoid) => {
  let got;
  try {
    got = fn();
  } catch (err) {
    got = `ERROR: ${err.message}`;
  }
  (got !== avoid ? pass : fail).push(`${name} → se esperaba distinto de ${JSON.stringify(avoid)}, obtenido ${JSON.stringify(got)}`);
};

const body = extractFn("newProjectId");
if (!body) {
  fail.push("no se encontró `function newProjectId(` en el fuente");
} else {
  // El contador de colisión vive fuera de la función en el fuente real; acá se inyecta
  // del mismo modo que `null-geometry-check` inyecta sus dependencias. El closure conserva
  // el binding entre llamadas, que es lo que garantiza la unicidad con relojes iguales.
  let lastProjectIdMs = 0;
  const newProjectId = new Function(
    "lastProjectIdMs",
    `return ((clock) => ${body});`
  )(lastProjectIdMs);

  const T = 1735700000000;
  const a = newProjectId(T);
  const b = newProjectId(T);

  run("el id conserva el prefijo proj-", () => a.startsWith("proj-") && b.startsWith("proj-"), true);
  run("sin colisión el reloj inyectado se respeta tal cual", () => a, "proj-" + T);
  notEq("dos proyectos con el mismo reloj obtienen ids distintos", () => b, a);
  run("un reloj que retrocede no repite el último id",
    () => {
      const c = newProjectId(T - 1);
      return c !== b && c !== a;
    },
    true);
}

// La función tiene que estar cableada en los puntos de creación, no sólo definida:
// ninguna creación puede seguir usando `"proj-" + Date.now()` directo.
run("ningún punto de creación usa `proj-` + Date.now() directo",
  () => (src.match(/"proj-" \+ Date\.now\(\)/g) || []).length, 0);
run("los tres puntos de creación pasan por newProjectId(Date.now())",
  () => (src.match(/newProjectId\(Date\.now\(\)\)/g) || []).length, 3);

console.log(JSON.stringify({ check: "r6.6 project id", file: file || "stdin", pass, fail }, null, 2));
process.exit(fail.length ? 1 : 0);
