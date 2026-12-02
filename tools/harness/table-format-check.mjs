// R21·C3 — formato de la tabla: reglas típicas de calidad de UI, cada una con su chequeo.
//
// Pedido del humano: «la tabla tiene errores de formato aplica reglas tipicas de UI para que
// cumpla los canones de calidad» (+ la captura con «SSEE SSEE F51742»).
//
// Reglas: texto secundario ≥ 11 px · contraste de texto ≥ 4.5:1 · números a la derecha ·
// texto truncado con `title` · filas de altura consistente · sin desborde horizontal de más ·
// encabezado fijo · foco y selección visibles · sin texto duplicado.
// El CSS se evalúa (styles.js se ejecuta) y se parsea; el render se verifica sobre el fuente
// salvo `compactSummary`, que se ejecuta. Correr contra una versión anterior tiene que dar ROJO.
//
//   node tools/harness/table-format-check.mjs <dir con src/>
//
// exit 0 todo verde · exit 1 alguna falla · exit 2 no se pudo leer el fuente
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";

const dir = process.argv[2];
if (!dir) {
  console.error("uso: node tools/harness/table-format-check.mjs <dir con src/>");
  process.exit(2);
}
const read = (f) => fs.readFileSync(path.join(dir, "src", f), "utf8");
let app, coreSrc, stylesSrc, catSrc;
try {
  app = read("app.js");
  coreSrc = read("table-core.js");
  stylesSrc = read("styles.js");
  catSrc = read("catalogs.js");
} catch (err) {
  console.error(`no se pudo leer el fuente: ${err.message}`);
  process.exit(2);
}

const pass = [];
const fail = [];
const check = (name, ok, detail = "") => (ok ? pass : fail).push(ok ? name : `${name} ${detail}`.trim());

// --- CSS evaluado y parseado ------------------------------------------------------
const sandbox = vm.createContext({ console });
sandbox.window = sandbox;
vm.runInContext(stylesSrc, sandbox);
const css = String(sandbox.window.__C_STYLES || "").replace(/\/\*[\s\S]*?\*\//g, "");
const rules = [];
for (const m of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
  const decl = {};
  for (const d of m[2].split(";")) {
    const i = d.indexOf(":");
    if (i > 0) decl[d.slice(0, i).trim()] = d.slice(i + 1).trim();
  }
  for (const sel of m[1].split(",")) rules.push({ sel: sel.trim().replace(/\s+/g, " "), decl });
}
const rulesFor = (sel) => rules.filter((r) => r.sel === sel);
const prop = (sel, name) => {
  const hit = rulesFor(sel).map((r) => r.decl[name]).filter((v) => v !== undefined);
  return hit.length ? hit[hit.length - 1] : undefined;
};

const lum = (hex) => {
  const h = hex.replace("#", "");
  const v = [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16) / 255)
    .map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * v[0] + 0.7152 * v[1] + 0.0722 * v[2];
};
const contrast = (a, b) => {
  const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
};
const HEX6 = /^#[0-9a-fA-F]{6}$/;

// 1) texto secundario no menor a 11 px
const TEXT_SELECTORS = [".compact-summary", ".eq-badge", ".remate-badge", ".prot-badge", ".ssee-badge", ".inter-badge",
  ".link-badge", ".sup-badge", ".meta-sub-row", ".col-filter", "tbody td", "thead th", ".num-cell", ".zone-pill"];
for (const sel of TEXT_SELECTORS) {
  for (const r of rulesFor(sel)) {
    if (!r.decl["font-size"]) continue;
    const px = parseFloat(r.decl["font-size"]);
    check(`tamaño: ${sel} no baja de 11px`, px >= 11, `(${r.decl["font-size"]})`);
  }
}
const renderStart = app.indexOf("function renderTable(");
const renderEnd = app.indexOf("function renderContextActionBar(");
const render = renderStart >= 0 && renderEnd > renderStart ? app.slice(renderStart, renderEnd) : "";
check("se pudo aislar renderTable", render.length > 1000);
const inlineSizes = [...render.matchAll(/style\.fontSize = "([\d.]+)px"/g)].map((m) => parseFloat(m[1]));
check("tamaño: ningún texto de fila fija un fontSize inline < 11px", inlineSizes.every((n) => n >= 11), `(${inlineSizes.join(",")})`);

// 2) contraste de texto ≥ 4.5:1
const TEXT_PAIRS = [".compact-summary", ".meta-sub-row", ".inter-badge", ".link-badge", ".eq-badge", ".remate-badge",
  ".prot-badge", ".ssee-badge", ".sel-mini-pill", ".num-cell"];
for (const sel of TEXT_PAIRS) {
  const fg = prop(sel, "color");
  const bg = prop(sel, "background") || "#FFFFFF";
  if (HEX6.test(fg || "") && HEX6.test(bg)) {
    const c = contrast(fg, bg);
    check(`contraste: ${sel} ≥ 4.5:1`, c >= 4.5, `(${fg} sobre ${bg} = ${c.toFixed(2)})`);
  }
}
const inlineColors = [...render.matchAll(/style\.color = "(#[0-9a-fA-F]{6})"/g)].map((m) => m[1]);
for (const col of new Set(inlineColors)) {
  if (col.toUpperCase() === "#FFFFFF") continue;
  const c = contrast(col, "#FFFFFF");
  check(`contraste: texto de fila ${col} sobre blanco ≥ 4.5:1`, c >= 4.5, `(${c.toFixed(2)})`);
}
// los controles del encabezado no se vuelven invisibles
const cfOp = parseFloat(prop(".col-filter", "opacity") ?? "1");
check("contraste: la flecha de filtro del encabezado no baja de opacidad .6", cfOp >= 0.6, `(opacity ${cfOp})`);
// bordes: el separador de filas se distingue del fondo
const sep = (prop("tbody tr", "border-bottom") || "").match(/#[0-9a-fA-F]{6}/)?.[0];
check("bordes: el separador de filas se distingue del blanco (≥ 1.2:1)", Boolean(sep) && contrast(sep, "#FFFFFF") >= 1.2,
  `(${sep} = ${sep ? contrast(sep, "#FFFFFF").toFixed(2) : "?"})`);

// 3) números a la derecha
check("números: .num-cell alineada a la derecha", prop(".num-cell", "text-align") === "right");
check("números: el encabezado de una columna numérica también", prop("thead th.num-col", "text-align") === "right");
const colsSrc = /const TABLE_COLUMNS = (\[[\s\S]*?\n  \]);/.exec(app);
const columns = colsSrc ? new Function(`return ${colsSrc[1]}`)() : [];
const numeric = columns.filter((c) => c.numeric).map((c) => c.id).sort().join(",");
check("números: numero, dist y coci se declaran numéricas en la lista de columnas", numeric === "coci,dist,numero", `(${numeric})`);
check("números: el encabezado recibe la clase de la columna numérica", /col\.numeric/.test(render));

// 4) texto truncado con title completo
check("truncado: toda celda de fila recibe title con su texto", /cell\.title = /.test(render) && /!cell\.title/.test(render));
check("truncado: el código de S/E de la sub-línea lleva title", /sEl\.title = /.test(render));
check("truncado: el código de un poste intermedio lleva title", /sp\.title = gn\.code|tdCode\.title = gn\.code/.test(render));

// 5) filas de altura consistente
const hpx = parseFloat(prop("tbody td", "height") || "0");
check("altura: las filas declaran una altura mínima uniforme (≥ 36px)", hpx >= 36, `(height ${prop("tbody td", "height")})`);
check("altura: la celda centra su contenido en vertical", prop("tbody td", "vertical-align") === "middle");
check("altura: las líneas secundarias no se parten", prop(".meta-sub-row", "white-space") === "nowrap" && prop(".compact-summary", "white-space") === "nowrap");

// 6) sin desborde horizontal de más: la compacta cabe en su propio ancho
{
  const num = (re) => Number((re.exec(app) || [])[1]);
  const codeMin = num(/const CODE_COLUMN_MIN = (\d+);/);
  const codeW = num(/const COMPACT_CODE_WIDTH = (\d+);/);
  const chrome = num(/const DRAWER_CHROME_WIDTH = (\d+);/);
  const ids = ["check", "numero"];
  const fixed = columns.filter((c) => ids.includes(c.id)).reduce((n, c) => n + (parseInt(c.width, 10) || 0), 0);
  const ok = [codeMin, codeW, chrome].every(Number.isFinite) && fixed + codeMin <= fixed + codeW;
  check("desborde: el mínimo de la tabla compacta cabe en el ancho compacto (no hay barra horizontal)", ok,
    `(min ${fixed + codeMin} vs ancho ${fixed + codeW})`);
}

// 7) encabezado fijo
check("encabezado: fijo (position: sticky; top: 0) y opaco",
  prop("thead th", "position") === "sticky" && prop("thead th", "top") === "0" && /^#|rgb/.test(prop("thead th", "background") || ""));

// 8) foco y selección visibles
const wrapOutline = prop(".table-wrap", "outline");
const focusRule = rulesFor(".table-wrap:focus-visible")[0];
check("foco: la tabla con foco de teclado dibuja un contorno",
  Boolean(focusRule) && /solid/.test(focusRule.decl.outline || ""), wrapOutline === "none" ? "(outline:none sin reemplazo)" : "");
check("selección: la fila seleccionada no depende sólo del fondo (marca lateral)",
  /inset/.test(prop("tbody tr.selected > td:first-child", "box-shadow") || ""));
check("selección: la fila enfocada tiene marca lateral propia",
  /inset/.test(prop("tbody tr.focused > td:first-child", "box-shadow") || ""));

// 9) texto duplicado «SSEE SSEE F51742»
{
  const ctx = vm.createContext({ console });
  ctx.window = ctx;
  vm.runInContext(catSrc, ctx);
  vm.runInContext(coreSrc, ctx);
  const env = {
    state: { zones: new Map(), columnFilters: new Map(), filterSups: new Set(),
      supervisors: new Map([["cc", { id: "cc", initials: "CC", name: "CC" }]]), statuses: new Map() },
    isHex: (s) => /^#[0-9a-f]{3,8}$/i.test(String(s)), getPointCode: (f) => String(f.get("codigo") || ""),
    UNASSIGNED_ZONE_COLOR: "#94A3B8", OPENING_COLOR: "#DC2626", EMPTY_FILTER_KEY: "__EMPTY__",
    LEGACY_COLOR_TO_SUP: {}, HIGH_CONTRAST_PALETTE: [], DEFAULT_SUPERVISORS: [], foldText: ctx.window.__C_CATALOGS.foldText
  };
  const api = ctx.window.__C_TABLE_CORE.createTableCore(env);
  const row = (m) => ({ get: (k) => m[k] });
  const withPrefix = api.compactSummary(row({ codigo: "P1", sseeCode: "SSEE F51742", bloqueId: "D", bloques: ["D"] }));
  const without = api.compactSummary(row({ codigo: "P1", sseeCode: "F51742", bloqueId: "D", bloques: ["D"] }));
  check("duplicado: un código que ya trae «SSEE » no se prefija otra vez", !/SSEE\s+SSEE/i.test(withPrefix), `("${withPrefix}")`);
  check("duplicado: el resumen dice «SSEE F51742» una sola vez", (withPrefix.match(/SSEE/g) || []).length === 1, `("${withPrefix}")`);
  check("duplicado: un código sin prefijo se muestra como «SSEE F51742»", without.startsWith("SSEE F51742") && !/SSEE\s+SSEE/i.test(without), `("${without}")`);
}
check("duplicado: en compacta la sub-línea no repite la S/E que ya dice el resumen", /sseeTxt && !state\.compactTable/.test(render));

console.log(JSON.stringify({ check: "table-format R21·C3", build: dir, pass, fail }, null, 2));
process.exit(fail.length ? 1 : 0);
