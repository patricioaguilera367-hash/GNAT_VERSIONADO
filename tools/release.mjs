#!/usr/bin/env node
// Publica una versión: la deja verificada, construida y ETIQUETADA en un solo paso, para que
// ningún build exista sin su tag (así cada diff entre versiones queda a mano: tools/versions.mjs).
//
//   node tools/release.mjs 13.9.4            publica de verdad
//   node tools/release.mjs 13.9.4 --dry-run  sólo revisa las condiciones; no escribe nada
//
// Aborta si: hay cambios sin commitear en lo rastreado, el tag ya existe, los chequeos fallan.
// Hace: notas de versión (si faltan, y las commitea) → chequeos con build → tag vX.Y.Z en HEAD.
// El push (rama y tag) lo hace el humano.
import { execFileSync, spawnSync } from "node:child_process";
import path from "node:path";

const repo = path.resolve(import.meta.dirname, "..");
const version = process.argv[2];
if (!/^\d+\.\d+\.\d+$/.test(version || "")) { console.error("uso: node tools/release.mjs X.Y.Z"); process.exit(2); }
const tag = `v${version}`;
const dry = process.argv.includes("--dry-run");
const git = (...a) => execFileSync("git", ["-C", repo, ...a], { encoding: "utf8" }).trim();
const run = (label, cmd, args) => {
  console.log(`\n== ${label}`);
  const r = spawnSync(cmd, args, { cwd: repo, stdio: "inherit" });
  if (r.status !== 0) { console.error(`\nFALLÓ: ${label}. No se creó ningún tag.`); process.exit(1); }
};

if (git("tag", "--list", tag)) { console.error(`el tag ${tag} ya existe`); process.exit(1); }
if (git("status", "--porcelain", "--untracked-files=no")) { console.error("hay cambios sin commitear en archivos rastreados: commitealos primero"); process.exit(1); }

if (dry) { console.log(`dry-run: ${tag} se puede publicar (tag libre, árbol rastreado limpio). No se hizo nada.`); process.exit(0); }

const notes = (await import("node:fs")).readFileSync(path.join(repo, "src", "patchnotes.js"), "utf8");
if (!notes.includes(`"version": "${version}"`)) {
  run("notas de versión", "node", ["tools/patchnotes.mjs", version]);
  git("add", "src/patchnotes.js");
  git("commit", "-m", `docs(patchnotes): release notes for ${version}`);
}
run("chequeos + build", "node", ["tools/run-checks.mjs", "--build", version]);
git("tag", tag);
console.log(`\nListo: ${tag} en ${git("rev-parse", "--short", "HEAD")}.\nSubilo vos:  git push origin main   y   git push origin ${tag}\nVer su diff: node tools/versions.mjs ${version}`);
