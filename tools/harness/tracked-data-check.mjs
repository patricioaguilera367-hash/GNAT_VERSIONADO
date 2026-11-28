// Chequeo permanente de higiene R2 sobre los archivos trackeados.
//
// Por qué existe (L12): `tools/data-guard.mjs` vigila un build con una lista
// permitida de extensiones, así que un `.mjs` cae en «extensión no permitida» y su
// contenido nunca se escanea. Una coordenada de red real puede volver a un archivo
// trackeado y nadie la ve. Este chequeo corre sobre `git ls-files` y no distingue
// extensiones para mirar contenido.
//
// Reglas:
//   1. Coordenada de red real. La señal es la LONGITUD dentro de [-80, -66]
//      (Chile): los fixtures sintéticos conservan la latitud en banda y desplazan
//      la longitud fuera (-100, -90, -62, -52), así que la latitud sola no
//      distingue y no se marca por su cuenta. Se exigen 2+ decimales porque la
//      coordenada real más corta del criterio de aceptación es -72.09 (2
//      decimales); una cifra con 1 decimal es una ubicación gruesa, no un dato de
//      red. La latitud se reporta como contexto del par, no como señal propia.
//   2. Nombre con patrón de preset de producción: pt-<n>, 4+ dígitos, separadores
//      `-`, `_` o espacio, en cualquier posición del nombre.
//   3. Contenedor comprimido: .zip .7z .rar .tar .gz .bz2 .xz.
//
//   node tools/harness/tracked-data-check.mjs              # archivos trackeados
//   node tools/harness/tracked-data-check.mjs <directorio> # árbol temporal (rojo)
//
// exit 0 verde · exit 1 rojo · exit 2 no se pudo reunir los archivos
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";

const PRESET_NAME = /pt[-_ ]?\d{4,}/i;
const ARCHIVE_EXTENSIONS = new Set([".zip", ".7z", ".rar", ".tar", ".gz", ".bz2", ".xz"]);
const DECIMAL = /-?\d{1,3}\.\d{2,}/g;

const LON_MIN = -80;
const LON_MAX = -66;
const LAT_MIN = -56;
const LAT_MAX = -17;

// Máxima distancia (en caracteres) entre una longitud y la latitud que la acompaña
// en el reporte. Es cosmética: la violación la decide la longitud, no el par.
const PAIR_WINDOW = 120;

function repoRoot() {
  try {
    return execFileSync("git", ["rev-parse", "--show-toplevel"], { encoding: "utf8" }).trim();
  } catch {
    return process.cwd();
  }
}

function walk(dir) {
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walk(full));
    else if (entry.isFile()) out.push(full);
  }
  return out;
}

function gatherFiles(target) {
  if (target) {
    const abs = path.resolve(target);
    if (!fs.existsSync(abs)) {
      console.error(`no existe el directorio ${abs}`);
      process.exit(2);
    }
    if (!fs.statSync(abs).isDirectory()) {
      console.error(`${abs} no es un directorio`);
      process.exit(2);
    }
    return { root: abs, files: walk(abs).map((full) => ({ rel: path.relative(abs, full), abs: full })) };
  }
  const root = repoRoot();
  let out;
  try {
    out = execFileSync("git", ["ls-files"], { encoding: "utf8", cwd: root });
  } catch (err) {
    console.error(`no se pudo listar los archivos trackeados: ${err.message}`);
    process.exit(2);
  }
  // El escáner no se escanea a sí mismo: su comentario de cabecera tiene que poder citar
  // los valores que detecta (`-72.09` y compañía), y si se mirara a sí mismo se marcaría
  // como violación y quedaría rojo para siempre. La exclusión es este único archivo.
  const SELF = path.join("tools", "harness", "tracked-data-check.mjs");
  const files = out
    .trim()
    .split("\n")
    .filter(Boolean)
    .filter((rel) => rel !== SELF && rel !== SELF.split(path.sep).join("/"))
    .map((rel) => ({ rel, abs: path.join(root, rel) }));
  return { root, files };
}

function lineOf(text, index) {
  let line = 1;
  for (let i = 0; i < index; i++) {
    if (text.charCodeAt(i) === 10) line++;
  }
  return line;
}

// Devuelve una violación por cada longitud dentro de la caja real. La latitud
// cercana se adjunta al mensaje como contexto, nunca como señal propia.
function scanCoordinates(file, text) {
  const tokens = [];
  DECIMAL.lastIndex = 0;
  let m;
  while ((m = DECIMAL.exec(text))) {
    const value = Number(m[0]);
    if (value >= LON_MIN && value <= LON_MAX) {
      tokens.push({ text: m[0], index: m.index, kind: "lon" });
    } else if (value >= LAT_MIN && value <= LAT_MAX) {
      tokens.push({ text: m[0], index: m.index, kind: "lat" });
    }
  }

  const found = [];
  for (const lon of tokens) {
    if (lon.kind !== "lon") continue;
    const line = lineOf(text, lon.index);
    let paired = null;
    let pairedDist = Infinity;
    for (const lat of tokens) {
      if (lat.kind !== "lat") continue;
      const dist = Math.abs(lat.index - lon.index);
      if (dist <= PAIR_WINDOW && dist < pairedDist) {
        paired = lat;
        pairedDist = dist;
      }
    }
    found.push(paired
      ? `${file.rel} → coordenada de red real: lon ${lon.text} / lat ${paired.text} (línea ${line})`
      : `${file.rel} → coordenada de red real: lon ${lon.text} (línea ${line})`);
  }
  return found;
}

const { root, files } = gatherFiles(process.argv[2] || null);

const fail = [];
const pass = [];
let presetOk = true;
let archiveOk = true;
let coordOk = true;

for (const file of files) {
  const name = path.basename(file.rel);
  const ext = path.extname(name).toLowerCase();

  if (PRESET_NAME.test(name)) {
    fail.push(`${file.rel} → nombre con patrón de preset de producción (pt-<n>)`);
    presetOk = false;
  }
  if (ARCHIVE_EXTENSIONS.has(ext)) {
    fail.push(`${file.rel} → contenedor comprimido (${ext})`);
    archiveOk = false;
    continue;
  }

  let text;
  try {
    text = fs.readFileSync(file.abs, "utf8");
  } catch {
    continue; // binario o ilegible: no hay coordenadas de texto que escanear
  }
  if (text.indexOf("\0") >= 0) continue;

  const coords = scanCoordinates(file, text);
  if (coords.length) {
    fail.push(...coords);
    coordOk = false;
  }
}

if (presetOk) pass.push("nombres de preset de producción: ninguno");
if (archiveOk) pass.push("contenedores comprimidos: ninguno");
if (coordOk) pass.push("coordenadas de red real: ninguna");

console.log(JSON.stringify({ check: "r2 tracked data hygiene", root, files: files.length, pass, fail }, null, 2));
process.exit(fail.length ? 1 : 0);
