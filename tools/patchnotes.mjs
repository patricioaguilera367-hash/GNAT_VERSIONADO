#!/usr/bin/env node
// ÚNICO escritor de src/patchnotes.js (notas de versión).
//
//   node tools/patchnotes.mjs <version> [--base <commit>] [--repo <dir>]
//
// Lee el `commit` de la entrada más nueva (la primera), lista `git log <commit>..HEAD`, se queda
// con los asuntos feat|fix|refactor sin el prefijo `tipo(ámbito):` y antepone una entrada.
// --base reemplaza al commit de la última entrada (sirve para sembrar la primera).
// Idempotente: si la versión ya tiene entrada, exit 1 sin tocar nada.
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";

const argv = process.argv.slice(2);
const opt = (name) => { const i = argv.indexOf(name); return i >= 0 ? argv[i + 1] : null; };
const repo = path.resolve(opt("--repo") || path.join(import.meta.dirname, ".."));
const version = argv.find((a, i) => !a.startsWith("--") && !(i > 0 && argv[i - 1].startsWith("--")));
if (!version) { console.error("uso: node tools/patchnotes.mjs <version> [--base <commit>] [--repo <dir>]"); process.exit(2); }

const file = path.join(repo, "src", "patchnotes.js");
const HEAD = "window.__C_PATCHNOTES = ";
let list = [];
if (fs.existsSync(file)) {
  const text = fs.readFileSync(file, "utf8");
  const a = text.indexOf("=");
  const b = text.lastIndexOf(";");
  try { list = JSON.parse(text.slice(a + 1, b)); } catch (e) { console.error(`patchnotes.js ilegible: ${e.message}`); process.exit(2); }
}
if (list.some((e) => e.version === version)) { console.error(`la versión ${version} ya tiene entrada; no se toca nada`); process.exit(1); }

const base = opt("--base") || list[0]?.commit;
if (!base) { console.error("no hay entrada previa: pasá --base <commit>"); process.exit(2); }

const git = (...a) => execFileSync("git", ["-C", repo, ...a], { encoding: "utf8" }).trim();
let log;
try { log = git("log", `${base}..HEAD`, "--pretty=%H%x09%s"); } catch (e) { console.error(`git log falló: ${e.message}`); process.exit(2); }
const notas = log.split("\n").filter(Boolean)
  .map((l) => l.split("\t").slice(1).join("\t"))
  .filter((s) => /^(feat|fix|refactor)(\([^)]*\))?!?:/.test(s))
  .map((s) => s.replace(/^\w+(\([^)]*\))?!?:\s*/, ""));

const entry = { version, fecha: new Date().toISOString().slice(0, 10), commit: git("rev-parse", "--short", "HEAD"), notas };
fs.mkdirSync(path.dirname(file), { recursive: true });
fs.writeFileSync(file, `// Generado por tools/patchnotes.mjs: no se edita a mano. Más nueva primero.\n${HEAD}${JSON.stringify([entry, ...list], null, 2)};\n`);
console.log(`v${version}: ${notas.length} nota(s) desde ${base.slice(0, 7)}`);
