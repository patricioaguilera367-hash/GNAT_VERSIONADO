#!/usr/bin/env node
// R7 — cada número derivado tiene un solo dueño.
//
// Tres chequeos, en el estilo de los otros *-check.mjs (ESM puro, sin dependencias,
// extrae los valores reales de las fuentes y compara; JSON con `fail`; exit 1 si
// algo deriva en dos direcciones):
//
//   1. panel width — 348 (CSS del cajón) + 358/188/395 (layout en app.js) derivan
//      de un único PANEL_WIDTH que vive en src/styles.js y se expone como
//      window.__PANEL_WIDTH.
//   2. README — el «Índice de versiones» debe coincidir con lo que generan los tags
//      del repositorio (misma lógica que tools/index-versions.mjs, pero sólo lectura:
//      nunca escribe el README).
//   3. request budget — si existiera un presupuesto de requests/retries en src/,
//      tiene que declararse una sola vez; hoy no existe, así que el criterio se
//      reporta como no aplicable en vez de inventar una constante.
//
//   node tools/harness/owner-check.mjs
//
// exit 0 verde · exit 1 rojo · exit 2 no se pudo leer el fuente
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const ROOT = process.cwd();

const read = (rel) => {
  try {
    return fs.readFileSync(path.join(ROOT, rel), "utf8").replace(/\r\n/g, "\n");
  } catch (err) {
    console.error(`no se pudo leer ${rel}: ${err.message}`);
    process.exit(2);
  }
};

const appSrc = read(path.join("src", "app.js"));
const stylesSrc = read(path.join("src", "styles.js"));

const pass = [];
const fail = [];
const check = (name, cond, detail) => {
  if (cond) pass.push(name);
  else fail.push(detail ? `${name} — ${detail}` : name);
};

const evalExpr = (expr, scope = {}) => {
  const keys = Object.keys(scope);
  return new Function(...keys, `return (${expr});`)(...keys.map((k) => scope[k]));
};

// ---------------------------------------------------------------------------
// 1. Panel width: un dueño, cuatro apariciones derivadas.
// ---------------------------------------------------------------------------
const ownerMatch = /const PANEL_WIDTH\s*=\s*(\d+)\s*;/.exec(stylesSrc);
const owner = ownerMatch ? Number(ownerMatch[1]) : null;

let css = null;
let exportedWidth = null;
try {
  const fakeWindow = {};
  new Function("window", stylesSrc)(fakeWindow);
  css = fakeWindow.__C_STYLES;
  exportedWidth = fakeWindow.__PANEL_WIDTH;
} catch (err) {
  fail.push(`panel: styles.js no evalúa — ${err.message}`);
}

const drawerRule = css ? (css.match(/\.drawer\s*\{[^}]*\}/) || [""])[0] : "";
const cssWidth = /width:\s*(\d+)px/.exec(drawerRule);

check("panel: el dueño PANEL_WIDTH se declara en styles.js", owner === 348, `obtenido ${owner}`);
check("panel: el CSS del cajón sale del dueño", cssWidth !== null && Number(cssWidth[1]) === 348, `css width ${cssWidth ? cssWidth[1] : "—"}`);
check("panel: styles.js expone window.__PANEL_WIDTH", exportedWidth === 348, `obtenido ${exportedWidth}`);
check(
  "panel: 348 vive una sola vez y sólo en styles.js",
  (stylesSrc.match(/\b348\b/g) || []).length === 1 && (appSrc.match(/\b348\b/g) || []).length === 0,
  `348 en styles.js: ${(stylesSrc.match(/\b348\b/g) || []).length}, en app.js: ${(appSrc.match(/\b348\b/g) || []).length}`
);

// Constantes derivadas en app.js, evaluadas con la declaración del dueño.
const constVal = (name, scope) => {
  const m = new RegExp(`const ${name}\\s*=\\s*([^;]+);`).exec(appSrc);
  if (!m) return { expr: null, val: null };
  const expr = m[1].trim();
  try {
    return { expr, val: evalExpr(expr, scope) };
  } catch {
    return { expr, val: null };
  }
};

const gap = constVal("PANEL_RIGHT_GAP", {});
const footprint = constVal("PANEL_FOOTPRINT", { PANEL_WIDTH: owner, PANEL_RIGHT_GAP: gap.val });
const centerOffset = constVal("PANEL_CENTER_OFFSET", { PANEL_WIDTH: owner, PANEL_RIGHT_GAP: gap.val });
const fitPad = constVal("PANEL_FIT_RIGHT_PAD", {
  PANEL_WIDTH: owner,
  PANEL_RIGHT_GAP: gap.val,
  PANEL_FOOTPRINT: footprint.val,
});

check("panel: PANEL_RIGHT_GAP = 10 (separación del cajón)", gap.val === 10, `obtenido ${gap.val}`);
check("panel: PANEL_FOOTPRINT deriva a 358", footprint.val === 358, `obtenido ${footprint.val}`);
check("panel: PANEL_CENTER_OFFSET deriva a 188", centerOffset.val === 188, `obtenido ${centerOffset.val}`);
check("panel: PANEL_FIT_RIGHT_PAD deriva a 395", fitPad.val === 395, `obtenido ${fitPad.val}`);

// Los tres sitios usan la constante derivada, no un número suelto.
const siteExpr = (re) => {
  const m = re.exec(appSrc);
  return m ? m[1].trim() : null;
};
const drawerWExpr = siteExpr(/const drawerW = \(state\.drawerOpen && !state\.collapsed\) \? ([^:]+) : 0;/);
const drawerRightOffsetExpr = siteExpr(/const drawerRightOffset = state\.drawerOpen && !state\.collapsed \? ([^:]+) : 0;/);
const padRightExpr = siteExpr(/const padRight = state\.drawerOpen && !state\.collapsed \? ([^:]+) : 40;/);

check("panel: drawerW deriva de PANEL_FOOTPRINT", drawerWExpr === "PANEL_FOOTPRINT", `obtenido ${drawerWExpr}`);
check("panel: drawerRightOffset deriva de PANEL_CENTER_OFFSET", drawerRightOffsetExpr === "PANEL_CENTER_OFFSET", `obtenido ${drawerRightOffsetExpr}`);
check("panel: padRight deriva de PANEL_FIT_RIGHT_PAD", padRightExpr === "PANEL_FIT_RIGHT_PAD", `obtenido ${padRightExpr}`);
check("panel: no quedan 358/188/395 sueltos en app.js", !/\b(358|188|395)\b/.test(appSrc));

// ---------------------------------------------------------------------------
// 2. README: el índice de versiones sale de los tags (sólo lectura).
// ---------------------------------------------------------------------------
const NOTES = {
  "v10.1": "el directorio dice 10.1 pero el manifest declara 10.2.0; el tag sigue al directorio",
  "v10.4": "el directorio dice 10.4 pero el manifest declara 10.3.0; el tag sigue al directorio",
};
const versionKey = (tag) => tag.replace(/^v/, "").split(".").map((n) => Number(n) || 0);

try {
  const git = (args) => execFileSync("git", args, { cwd: ROOT, encoding: "utf8" }).trim();

  const tags = git(["tag", "-l"])
    .split("\n")
    .map((t) => t.trim())
    .filter(Boolean)
    .sort((a, b) => {
      const ka = versionKey(a);
      const kb = versionKey(b);
      for (let i = 0; i < Math.max(ka.length, kb.length); i++) {
        const d = (ka[i] || 0) - (kb[i] || 0);
        if (d !== 0) return d;
      }
      return a.localeCompare(b);
    });

  const rows = [];
  for (const tag of tags) {
    let manifestVersion = "—";
    try {
      const manifest = JSON.parse(git(["show", `${tag}:extension/manifest.json`]));
      manifestVersion = manifest.version || "—";
    } catch {
      // un tag sin manifest se indexa igual: el hueco queda visible
    }
    const date = git(["log", "-1", "--format=%ad", "--date=format:%Y-%m-%d %H:%M", tag]);
    const files = git(["ls-tree", "-r", "--name-only", tag, "--", "extension"]).split("\n").filter(Boolean).length;
    const notes = [];
    if (NOTES[tag]) notes.push(NOTES[tag]);
    const tagged = tag.replace(/^v/, "");
    if (manifestVersion !== "—" && manifestVersion !== tagged) {
      notes.push(`el tag dice ${tagged} y el manifest declara ${manifestVersion}`);
    }
    rows.push(`| \`${tag}\` | ${date} | ${manifestVersion} | ${files} | ${notes.join("; ")} |`);
  }

  const startMarker = "| Tag | Fecha | Manifest | Archivos | Nota |";
  const readme = read("README.md");
  const lines = readme.split("\n");
  const headerLine = lines.findIndex((l) => l.startsWith(startMarker));
  if (headerLine < 0) {
    fail.push("readme: no se encontró el encabezado del índice");
  } else {
    let endLine = headerLine;
    while (endLine + 1 < lines.length && lines[endLine + 1].startsWith("|")) endLine++;
    const current = lines.slice(headerLine, endLine + 1);
    const expected = [startMarker, "| --- | --- | --- | --- | --- |", ...rows];

    const missing = expected.filter((l) => !current.includes(l));
    const extra = current.filter((l) => !expected.includes(l));
    if (missing.length || extra.length) {
      fail.push(`readme: el índice no sale de los tags — faltan ${missing.length} fila(s), sobran ${extra.length}`);
      for (const m of missing) fail.push(`readme: falta ${m}`);
      for (const e of extra) fail.push(`readme: sobra ${e}`);
    } else {
      pass.push(`readme: el índice coincide con ${rows.length} tags`);
    }
  }
} catch (err) {
  fail.push(`readme: no se pudo comparar el índice con los tags — ${err.message}`);
}

// ---------------------------------------------------------------------------
// 3. Request budget: si hay presupuesto de requests/retries en src/, un solo dueño.
// ---------------------------------------------------------------------------
const budgetDecls = new Map();
const BUDGET_RE = /\b(const|let|var)\s+([A-Za-z0-9_]*(?:REQUEST|RETRY|ATTEMPT|BUDGET|PRESUPUESTO)[A-Za-z0-9_]*)\s*=/g;
for (const file of fs.readdirSync(path.join(ROOT, "src")).filter((f) => f.endsWith(".js"))) {
  const src = read(path.join("src", file));
  let m;
  while ((m = BUDGET_RE.exec(src))) {
    const name = m[2];
    if (!budgetDecls.has(name)) budgetDecls.set(name, []);
    if (!budgetDecls.get(name).includes(file)) budgetDecls.get(name).push(file);
  }
}
const duplicated = [...budgetDecls.entries()].filter(([, files]) => files.length > 1);
if (duplicated.length) {
  for (const [name, files] of duplicated) {
    fail.push(`budget: ${name} se declara en más de un lugar — ${files.join(", ")}`);
  }
} else {
  pass.push("budget: no hay presupuesto de requests/retries duplicado en src/ — criterio no aplicable (no se inventa constante)");
}

console.log(JSON.stringify({ check: "r7 owner", pass, fail }, null, 2));
process.exit(fail.length ? 1 : 0);
