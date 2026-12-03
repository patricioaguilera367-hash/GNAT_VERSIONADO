#!/usr/bin/env node
// Índice de versiones, derivado de los tags (nunca escrito a mano): para cada vX.Y.Z, el
// commit, la fecha, el tamaño del cambio contra la versión anterior y el comando exacto para
// ver ese diff. Un diff entre versiones es `git diff vA vB`: git es el único dueño de la historia.
//
//   node tools/versions.mjs              tabla de las últimas 15 versiones
//   node tools/versions.mjs --all        todas
//   node tools/versions.mjs 13.9.3       el diff de esa versión contra la anterior (--stat y archivos)
import { execFileSync } from "node:child_process";
import path from "node:path";

const repo = path.resolve(import.meta.dirname, "..");
const git = (...a) => execFileSync("git", ["-C", repo, ...a], { encoding: "utf8" }).trim();
const semver = (t) => t.slice(1).split(".").map(Number);
const cmp = (a, b) => { const x = semver(a), y = semver(b); for (let i = 0; i < 3; i++) if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) - (y[i] || 0); return 0; };
const tags = git("tag", "--list", "v*").split("\n").filter((t) => /^v\d+\.\d+(\.\d+)?$/.test(t)).sort(cmp);
const arg = process.argv[2];
const prevOf = (t) => tags[tags.indexOf(t) - 1] || null;

if (arg && !arg.startsWith("--")) {
  const tag = arg.startsWith("v") ? arg : `v${arg}`;
  if (!tags.includes(tag)) { console.error(`no existe el tag ${tag}. Tags: ${tags.slice(-5).join(", ")}…`); process.exit(1); }
  const prev = prevOf(tag);
  if (!prev) { console.log(git("show", "--stat", "--format=%h %s", tag)); process.exit(0); }
  console.log(`${prev} → ${tag}\n`);
  console.log(git("diff", "--stat", prev, tag));
  console.log(`\nDiff completo:  git diff ${prev} ${tag}\nUn archivo:     git diff ${prev} ${tag} -- src/app.js\nCommits:        git log --oneline ${prev}..${tag}`);
  process.exit(0);
}

const shown = process.argv.includes("--all") ? tags : tags.slice(-15);
console.log("| Tag | Fecha | Commit | Commits | Archivos | Diff |\n|---|---|---|---|---|---|");
for (const t of shown) {
  const prev = prevOf(t);
  const date = git("log", "-1", "--format=%cs", t);
  const sha = git("rev-list", "-1", "--abbrev-commit", t);
  const n = prev ? git("rev-list", "--count", `${prev}..${t}`) : "-";
  const files = prev ? git("diff", "--shortstat", prev, t).replace(/\s+/g, " ") || "sin cambios" : "-";
  console.log(`| ${t} | ${date} | ${sha} | ${n} | ${files} | ${prev ? `git diff ${prev} ${t}` : "-"} |`);
}
