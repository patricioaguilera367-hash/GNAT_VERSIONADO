// R6.3 — Drain duplicado. Existe un único owner del drain: la cancelación NO suelta
// `running` (lo suelta la corrida que lo tomó, al terminar), así que cancelar y
// reencolar no abre un segundo drain; al terminar la corrida se reencola exactamente
// una vez.
//
// El chequeo extrae `canStartDrain`, `claimDrain`, `cancelDrain` y `releaseDrain` del
// fuente real y evalúa la transición de cancelación y el ciclo de propiedad; no
// reimplementa la lógica.
//
//   node tools/harness/drain-owner-check.mjs [src/app.js]
//
// exit 0 verde · exit 1 rojo · exit 2 no se pudo leer el fuente
import fs from "node:fs";
import path from "node:path";

const file = process.argv[2] || path.join("src", "app.js");
let src;
try {
  src = fs.readFileSync(file, "utf8");
} catch (err) {
  console.error(`no se pudo leer ${file}: ${err.message}`);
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
  if (anchor < 0) {
    console.error(`ROJO: no se encontró \`function ${name}(\` en el fuente.`);
    process.exit(1);
  }
  const body = sliceBalanced(src, src.indexOf("{", anchor), "{", "}");
  if (!body) {
    console.error(`ROJO: el cuerpo de ${name} no está balanceado.`);
    process.exit(1);
  }
  return body;
}

const canStartDrain = new Function(`return ((q) => ${extractFn("canStartDrain")});`)();
const claimDrain = new Function("canStartDrain", `return ((q) => ${extractFn("claimDrain")});`)(canStartDrain);
const cancelDrain = new Function(`return ((q) => ${extractFn("cancelDrain")});`)();
const releaseDrain = new Function(`return ((q) => ${extractFn("releaseDrain")});`)();

const pass = [];
const fail = [];
const run = (name, fn, want) => {
  let got;
  try {
    got = fn();
  } catch (err) {
    got = `ERROR: ${err.message}`;
  }
  (got === want ? pass : fail).push(`${name} → esperado ${JSON.stringify(want)}, obtenido ${JSON.stringify(got)}`);
};

const freshQueue = () => ({ running: false, paused: false, cancelled: false, items: [] });
const makeItem = () => {
  let st = "loading";
  return { get: () => st, set: (_k, v) => { st = v; } };
};

run("cola libre puede arrancar",
  () => canStartDrain(freshQueue()), true);
run("cola con un drain en curso no arranca otro (un único owner)",
  () => canStartDrain({ running: true, paused: false }), false);
run("cola en pausa no arranca",
  () => canStartDrain({ running: false, paused: true }), false);
run("sin cola no arranca",
  () => canStartDrain(null), false);

// La transición real que vivía en el botón de cancelar (R6.3): cancelar NO suelta el
// owner. Si `cancelDrain` volviera a poner `q.running = false`, esto falla.
run("cancelar mientras un drain corre conserva el owner (running sigue true)",
  () => {
    const q = freshQueue();
    claimDrain(q);
    cancelDrain(q);
    return q.running;
  }, true);

run("tras cancelar no se puede arrancar un segundo drain",
  () => {
    const q = freshQueue();
    claimDrain(q);
    cancelDrain(q);
    return canStartDrain(q);
  }, false);

// Cancelar y reencolar: durante la corrida no arranca nada; al terminar arranca una
// sola vez, y con ese owner tomado ya no arranca una segunda.
run("cancelar y reencolar arranca exactamente una corrida después de terminar",
  () => {
    const q = freshQueue();
    claimDrain(q);                          // primer drain, owner tomado
    cancelDrain(q);                         // pide parar, no suelta running
    q.items.push(makeItem(), makeItem());   // reencolar
    const duringRun = canStartDrain(q);     // false: no arranca mientras corre
    const restart = releaseDrain(q);        // la corrida termina y suelta el owner
    const claimed = claimDrain(q);          // arranca la única corrida siguiente
    const second = canStartDrain(q);        // con owner tomado, no arranca una segunda
    return duringRun === false && restart === true && claimed === true && second === false;
  }, true);

console.log(JSON.stringify({ check: "r6.3 drain owner", file, pass, fail }, null, 2));
process.exit(fail.length ? 1 : 0);
