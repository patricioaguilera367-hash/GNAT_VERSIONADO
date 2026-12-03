// R13 — Pantalla «Info»: núcleo puro, herramienta de notas de versión y cableado estructural.
//
//   node tools/harness/info-check.mjs [raíz-del-repo]
//
// exit 0 verde · exit 1 rojo · exit 2 no se pudo leer algo
// Carga src/info-core.js real (no reimplementa). Fixtures sintéticos: sin datos reales.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync, spawnSync } from "node:child_process";

const ROOT = path.resolve(process.argv[2] || ".");
let failures = 0;
const check = (name, ok, detail = "") => {
  if (!ok) { failures++; console.error(`ROJO: ${name}${detail ? ` — ${detail}` : ""}`); }
  else console.log(`ok   ${name}`);
};
const read = (rel) => {
  try { return fs.readFileSync(path.join(ROOT, rel), "utf8"); } catch { return null; }
};

// --- núcleo puro --------------------------------------------------------------------
const coreSrc = read("src/info-core.js");
let core = null;
if (coreSrc == null) check("src/info-core.js existe", false);
else {
  try {
    const win = {};
    new Function("window", coreSrc)(win);
    core = win.__C_INFO_CORE || null;
  } catch (e) { check("src/info-core.js carga", false, e.message); }
  check("expone __C_INFO_CORE", !!core);
}
if (core) {
  // R18 S5: descriptionTypes agrupa por el texto del ultimo parentesis del display, top 15 ordenado.
  check("R18: descriptionTypes es funcion", typeof core.descriptionTypes === "function", typeof core.descriptionTypes);
  if (typeof core.descriptionTypes === "function") {
    const dt = core.descriptionTypes(["F1 (Poste de hormigón)", "F2 (Poste de hormigón)", "F3 (Seccionador) (Cuchilla)", "F4 (Cuchilla)", "F5 (Cuchilla)", "F6 (Calle)", "sin parentesis", "F7 ()", "F8 (Cuchilla)"]);
    check("R18: agrupa por ultimo parentesis y ordena (cantidad desc, texto asc)", JSON.stringify(dt) === JSON.stringify([{ type: "Cuchilla", count: 4 }, { type: "Poste de hormigón", count: 2 }, { type: "Calle", count: 1 }]), JSON.stringify(dt));
    const many = Array.from({ length: 20 }, (_, i) => `X (T${String(i).padStart(2, "0")})`);
    check("R18: top 15", core.descriptionTypes(many).length === 15 && core.descriptionTypes([]).length === 0 && core.descriptionTypes(null).length === 0);
  }
  // R22 / S6: línea «Historial de cambios» con la cantidad de entradas.
  check("describeHistory(12) es «Historial de cambios» con la cantidad", typeof core.describeHistory === "function" && core.describeHistory(12).label === "Historial de cambios" && /12/.test(core.describeHistory(12).value), JSON.stringify(core.describeHistory && core.describeHistory(12)));
  check("describeHistory(0) dice 0; sin dato no inventa un número", typeof core.describeHistory === "function" && /\b0\b/.test(core.describeHistory(0).value) && !/\d/.test(core.describeHistory("?").value), typeof core.describeHistory === "function" ? JSON.stringify([core.describeHistory(0), core.describeHistory("?")]) : "falta");
  check("formatBytes(0)", core.formatBytes(0) === "0 B", core.formatBytes(0));
  check("formatBytes(1023)", core.formatBytes(1023) === "1023 B", core.formatBytes(1023));
  check("formatBytes(1024)", core.formatBytes(1024) === "1.0 KB", core.formatBytes(1024));
  check("formatBytes(1.5 MB)", core.formatBytes(1.5 * 1024 * 1024) === "1.5 MB", core.formatBytes(1.5 * 1024 * 1024));

  const h1 = core.idbLocationHint("https://st.saesa.cl:8082", "Brave");
  check("idbLocationHint con puerto", h1.includes("https_st.saesa.cl_8082.indexeddb.leveldb"), h1);
  check("idbLocationHint usa el navegador", h1.includes("Brave"), h1);
  check("idbLocationHint plantilla Chromium", h1.includes("User Data") && h1.includes("IndexedDB"), h1);
  const h2 = core.idbLocationHint("https://x.cl", "Chrome");
  check("idbLocationHint puerto por defecto -> 0", h2.includes("https_x.cl_0.indexeddb.leveldb"), h2);

  const d = core.describeStorage({
    dbName: "DB_X", dbVersion: 7, stores: { projects: 3, settings: 1, gnat_catalog: 250 },
    usage: 1536, quota: 1024 * 1024, origin: "https://x.cl"
  });
  const text = JSON.stringify(d);
  check("describeStorage trae base y versión", text.includes("DB_X") && text.includes("7"), text);
  check("describeStorage trae conteos", text.includes("250") && text.includes("projects"), text);
  check("describeStorage trae uso formateado", text.includes("1.5 KB"), text);
  const dNoEst = core.describeStorage({ dbName: "A", dbVersion: 1, stores: {}, origin: "https://x.cl" });
  check("describeStorage sin estimate no revienta", Array.isArray(dNoEst) || typeof dNoEst === "object");

  const g = core.groupPatchnotes([
    { version: "2.0.0", fecha: "2026-02-01", commit: "bbb", notas: ["b1", "b2"] },
    { version: "1.0.0", fecha: "2026-01-01", commit: "aaa", notas: ["a1"] }
  ]);
  check("groupPatchnotes conserva orden (más nueva primero)", Array.isArray(g) && g.length === 2 && JSON.stringify(g[0]).includes("2.0.0") && JSON.stringify(g[1]).includes("1.0.0"), JSON.stringify(g));
  check("groupPatchnotes incluye notas", JSON.stringify(g).includes("b2"));
  // R15: formas de código aprendidas de lo guardado (primer carácter literal; letras=L<n>, dígitos=D<n>)
  const sh = core.codeShapes ? core.codeShapes(["FBC1234", "FBC9999", "FAH0001", "FT123", "FBG77", "X-1"]) : null;
  check("codeShapes agrupa por forma y ordena", JSON.stringify(sh) === JSON.stringify([{ shape: "F+L2+D4", count: 3 }, { shape: "F+L1+D3", count: 1 }, { shape: "F+L2+D2", count: 1 }, { shape: "X+-+D1", count: 1 }]), JSON.stringify(sh));
  check("codeShapes vacío", JSON.stringify(core.codeShapes ? core.codeShapes([]) : null) === "[]");
  const rec = core.recoveryLine ? core.recoveryLine(["A", "B", "C"], new Set(["A", "C"])) : null;
  check("recoveryLine cuenta y nombra los que faltan", JSON.stringify(rec) === JSON.stringify({ found: 2, total: 3, missing: ["B"] }), JSON.stringify(rec));
  const ge = core.groupPatchnotes([]);
  check("groupPatchnotes vacío", Array.isArray(ge) && ge.length === 0);
  check("groupPatchnotes undefined", Array.isArray(core.groupPatchnotes(undefined)) && core.groupPatchnotes(undefined).length === 0);
}

// --- tools/patchnotes.mjs en un repo sintético ---------------------------------------
const tool = path.join(ROOT, "tools", "patchnotes.mjs");
if (!fs.existsSync(tool)) check("tools/patchnotes.mjs existe", false);
else {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "info-check-"));
  const git = (...a) => execFileSync("git", ["-C", tmp, "-c", "user.email=t@t", "-c", "user.name=t", ...a], { encoding: "utf8" }).trim();
  try {
    git("init", "-q");
    fs.mkdirSync(path.join(tmp, "src"));
    const commit = (file, msg) => { fs.writeFileSync(path.join(tmp, file), msg); git("add", "-A"); git("commit", "-q", "-m", msg); };
    commit("base.txt", "chore: base");
    const base = git("rev-parse", "HEAD");
    commit("a.txt", "feat(red): poste nuevo");
    commit("b.txt", "fix(ui): arregla botón");
    commit("c.txt", "chore: limpieza");
    commit("d.txt", "refactor(core): ordena");
    const run = (...a) => spawnSync(process.execPath, [tool, ...a, "--repo", tmp], { encoding: "utf8" });
    const r1 = run("9.9.9", "--base", base);
    check("patchnotes primera corrida exit 0", r1.status === 0, r1.stderr);
    const file = path.join(tmp, "src", "patchnotes.js");
    let list = null;
    try {
      const win = {};
      new Function("window", fs.readFileSync(file, "utf8"))(win);
      list = win.__C_PATCHNOTES;
    } catch (e) { check("patchnotes.js generado carga", false, e.message); }
    const e0 = list?.[0];
    check("entrada con versión/fecha/commit", e0?.version === "9.9.9" && /^\d{4}-\d{2}-\d{2}$/.test(e0?.fecha) && e0?.commit === git("rev-parse", "--short", "HEAD"), JSON.stringify(e0));
    const notas = (e0?.notas || []).slice().sort();
    check("sólo feat/fix/refactor, sin prefijo", JSON.stringify(notas) === JSON.stringify(["arregla botón", "ordena", "poste nuevo"]), JSON.stringify(notas));
    const before = fs.readFileSync(file, "utf8");
    const r2 = run("9.9.9");
    check("idempotencia: segunda corrida exit 1", r2.status === 1, `status ${r2.status}`);
    check("idempotencia: archivo intacto", fs.readFileSync(file, "utf8") === before);
    commit("e.txt", "feat(x): otra");
    const r3 = run("9.9.10");
    check("segunda versión parte del commit de la última entrada", r3.status === 0, r3.stderr);
    const win3 = {};
    new Function("window", fs.readFileSync(file, "utf8"))(win3);
    const l3 = win3.__C_PATCHNOTES || [];
    check("la nueva entrada va primero y trae sólo lo posterior", l3[0]?.version === "9.9.10" && l3.length === 2 && JSON.stringify(l3[0].notas) === JSON.stringify(["otra"]), JSON.stringify(l3[0]));
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

// --- estructural --------------------------------------------------------------------
const bg = read("src/background.js");
const app = read("src/app.js");
if (bg == null || app == null) { console.error("no se pudo leer src/"); process.exit(2); }
const filesIdx = (n) => bg.indexOf(`"src/${n}.js"`);
check("background.js lista info-core.js antes de app.js", filesIdx("info-core") > 0 && filesIdx("info-core") < filesIdx("app"));
check("background.js lista patchnotes.js antes de app.js", filesIdx("patchnotes") > 0 && filesIdx("patchnotes") < filesIdx("app"));
check("background.js inyecta __C_VERSION desde getManifest", /__C_VERSION\s*=\s*[^;]*getManifest\(\)\.version|__C_VERSION[\s\S]{0,200}/.test(bg) && bg.includes("__C_VERSION") && bg.includes("getManifest()"));
check("__C_VERSION se inyecta antes de la lista de archivos", bg.indexOf("__C_VERSION") > 0 && bg.indexOf("__C_VERSION") < filesIdx("app"));
check("un solo punto de inyección de archivos", (bg.match(/files:\s*\[/g) || []).length === 1);
check("app.js no declara constante de versión literal", !/(const|let|var)\s+\w*VERSION\w*\s*=\s*["'`]\d/i.test(app));
const nameUses = app.split(/\r?\n/).filter((l) => l.includes("CentralityLocalV10"));
check("'CentralityLocalV10' sólo en DB_NAME", nameUses.length === 1 && /DB_NAME\s*=/.test(nameUses[0]), nameUses.join(" | "));
check("el modal Info reusa modalBackdrop (no define otro)", (app.match(/const modalBackdrop\s*=/g) || []).length === 1 && /function openInfoModal[\s\S]{0,600}modalBackdrop/.test(app));
check("R18: Info lista gnat_objects y usa descriptionTypes", app.includes("gnat_objects") && app.includes("descriptionTypes("));
check("app.js usa __C_INFO_CORE", app.includes("__C_INFO_CORE"));

if (failures) { console.error(`\n${failures} falla(s)`); process.exit(1); }
console.log("\ninfo-check verde");
