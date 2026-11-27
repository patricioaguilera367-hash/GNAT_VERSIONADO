// R6.1 — Autoguardado silencioso. Dos cosas tienen que ser verdad: (1) el manejador
// de resultado deja el badge en error visible con su motivo ante un fallo y lo limpia
// ante un guardado exitoso posterior; (2) `autosaveNow` efectivamente enruta el
// rechazo de `dbPutProject` por ese manejador (el try/catch), no por un console.warn.
//
// El chequeo extrae `handleAutosaveResult` y `autosaveNow` del fuente real y los
// evalúa con dependencias falsas; no reimplementa la lógica.
//
//   node tools/harness/autosave-check.mjs [src/app.js]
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

// --- handleAutosaveResult -------------------------------------------------
const seen = [];
const updateSaveIndicator = (txt) => seen.push(txt);
const makeHandler = new Function("updateSaveIndicator", `return ((result) => ${extractFn("handleAutosaveResult")});`);
const handleAutosaveResult = makeHandler(updateSaveIndicator);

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

run("fallo de guardado deja el badge en error con su motivo",
  () => { seen.length = 0; handleAutosaveResult({ ok: false, error: "QuotaExceededError" }); return seen[seen.length - 1]; },
  "Error al guardar: QuotaExceededError");

run("un guardado exitoso posterior limpia el error",
  () => { seen.length = 0; handleAutosaveResult({ ok: false, error: "QuotaExceededError" }); handleAutosaveResult({ ok: true, label: "Guardado · solo navegador" }); return seen[seen.length - 1]; },
  "Guardado · solo navegador");

run("fallo sin mensaje usa un motivo genérico",
  () => { seen.length = 0; handleAutosaveResult({ ok: false }); return seen[seen.length - 1]; },
  "Error al guardar: error desconocido");

// --- autosaveNow (cableado try/catch) --------------------------------------
const makeAutosave = new Function(
  "state", "updateSaveIndicator", "serializeProjectPayload", "dbPutProject", "writeToBackupFolder", "handleAutosaveResult",
  `return (async () => ${extractFn("autosaveNow")});`
);

const handled = [];
const fakeHandle = (r) => handled.push(r);
const noop = () => {};
const serialize = () => ({ updatedAt: 1, registros: [], bloques: [] });
const makeState = () => ({
  points: [{}],
  zones: new Map(),
  dirty: true,
  backupDirHandle: { name: "Carpeta" },
  projectId: "proj-1",
  projectName: "Proyecto"
});

const runSave = async (name, opts, wantLast) => {
  handled.length = 0;
  let threw = null;
  try {
    await makeAutosave(makeState(), noop, serialize, opts.dbPut, opts.write, fakeHandle)();
  } catch (err) {
    threw = err.message;
  }
  const last = handled[handled.length - 1];
  const ok = !threw && JSON.stringify(last) === JSON.stringify(wantLast);
  const got = threw ? `THREW: ${threw}` : JSON.stringify(last);
  (ok ? pass : fail).push(`${name} → esperado ${JSON.stringify(wantLast)}, obtenido ${got}`);
};

await runSave("un rechazo de dbPutProject llega al manejador como error visible",
  { dbPut: async () => { throw new Error("QuotaExceededError"); }, write: async () => false },
  { ok: false, error: "QuotaExceededError" });

await runSave("un guardado sin backup llega al manejador como éxito",
  { dbPut: async () => {}, write: async () => false },
  { ok: true, label: "Guardado · solo navegador" });

await runSave("un guardado con backup llega al manejador con el nombre de la carpeta",
  { dbPut: async () => {}, write: async () => true },
  { ok: true, label: "Guardado en Carpeta" });

console.log(JSON.stringify({ check: "r6.1 autosave", file, pass, fail }, null, 2));
process.exit(fail.length ? 1 : 0);
