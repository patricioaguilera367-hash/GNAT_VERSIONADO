#!/usr/bin/env node
// R25a — pulido de la interfaz (S1-S5), chequeo estático + vm (sin navegador).
//
// Fuente: odd/audits/ui-critique-2026-12-03.md y odd/tasks/remediacion-auditoria.md «R25».
//   S1 barra de selección (ctxBar): rótulos, un solo estilo, espacio propio, «Limpiar selección»,
//      «Vincular apertura» sin la ✕ que se lee como cancelar.
//   S2 menú contextual de fila: frecuentes → secundarias → Eliminar separado al final, cabecera
//      «Aplica a N seleccionados», íconos de línea (sin emoji), sin «Centrar en mapa» (lo cubre la mira / Alt+clic).
//   S3 aviso de Eliminar con «Deshacer» = el mismo performUndo que Ctrl+Z (un solo dueño).
//   S4 menú Vista (Pines alineado, encabezado del tercer grupo) y Archivo (deshabilitados dicen por qué, Info con encabezado).
//   S5 todo botón sólo de ícono lleva title Y aria-label.
// El render real (geometría, orden, emoji, Deshacer) lo mide ui-polish-render-check.mjs.
//
//   node tools/harness/ui-polish-check.mjs <dir con src/>
// exit 0 verde · exit 1 rojo · exit 2 no se pudo leer el fuente
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";

const dir = process.argv[2];
if (!dir) { console.error("uso: node tools/harness/ui-polish-check.mjs <dir con src/>"); process.exit(2); }
let app, styles;
try {
  app = fs.readFileSync(path.join(dir, "src", "app.js"), "utf8").replace(/\r\n/g, "\n");
  styles = fs.readFileSync(path.join(dir, "src", "styles.js"), "utf8");
} catch (err) { console.error(`no se pudo leer el fuente: ${err.message}`); process.exit(2); }

let failures = 0;
const check = (name, ok, detail = "") => {
  if (!ok) { failures++; console.error(`ROJO: ${name}${detail ? ` — ${detail}` : ""}`); }
};

const balanced = (s, open, o, c) => {
  let depth = 0;
  for (let i = open; i < s.length; i++) {
    if (s[i] === o) depth++;
    else if (s[i] === c && --depth === 0) return i;
  }
  return -1;
};
const extractFn = (name) => {
  const anchor = app.indexOf(`function ${name}(`);
  if (anchor < 0) return "";
  const po = app.indexOf("(", anchor);
  const pc = balanced(app, po, "(", ")");
  const bo = app.indexOf("{", pc);
  const bc = balanced(app, bo, "{", "}");
  return bc < 0 ? "" : app.slice(anchor, bc + 1);
};
// Cuerpo de `X.onclick = () => { ... };` (menús de la barra superior).
const onclickBody = (name) => {
  const a = app.indexOf(`${name}.onclick = `);
  if (a < 0) return "";
  const bo = app.indexOf("{", a);
  const bo2 = app.indexOf("[", a);
  const isArr = bo2 > 0 && bo2 < bo;
  const start = isArr ? bo2 : bo;
  const end = balanced(app, start, isArr ? "[" : "{", isArr ? "]" : "}");
  return end < 0 ? "" : app.slice(a, end + 1);
};
const EMOJI = /\p{Extended_Pictographic}/u;
const order = (body, needles) => {
  const idx = needles.map((n) => body.indexOf(n));
  return idx.every((i) => i >= 0) && idx.every((v, i) => i === 0 || v > idx[i - 1]);
};

// --- S1 barra de selección -------------------------------------------------------------------
{
  const bar = extractFn("renderContextActionBar");
  check("S1: renderContextActionBar existe", bar.length > 0);
  for (const label of ["Asignar zona", "Estado", "Vincular apertura", "Más", "Limpiar selección"]) {
    check(`S1: la barra rotula «${label}»`, bar.includes(label));
  }
  check("S1: sin el botón azul excepcional (ctx-accent)", !bar.includes("ctx-accent") && !styles.includes("ctx-accent"));
  check("S1: «Vincular apertura» sin ✕ (se lee como cancelar)", !bar.includes("✕"));
  check("S1: ningún botón de la barra es un «×» pelado", !/"×"/.test(bar));
  check("S1: la barra reserva su propio espacio (flex sin encoger, no superpuesta)",
    /\.ctx-bar\s*\{[^}]*flex:\s*0 0 auto/.test(styles.replace(/\\n/g, "\n")) && !/\.ctx-bar\s*\{[^}]*position:\s*(absolute|fixed)/.test(styles.replace(/\\n/g, "\n")));
}

// --- S2 menú contextual ----------------------------------------------------------------------
{
  const menu = extractFn("openContextMenu");
  check("S2: openContextMenu existe", menu.length > 0);
  check("S2: orden frecuentes → secundarias → Eliminar",
    order(menu, ["Detalles", "Estado", "Zona", "Marcar como apertura", "Sincronizar con GNAT", "Color de referencia", "Eliminar"]));
  check("S2: Eliminar va separado (pop-sep) y es lo último", /pop-sep[\s\S]*Eliminar/.test(menu) && menu.lastIndexOf("Eliminar") > menu.lastIndexOf("Color de referencia"));
  check("S2: cabecera «Aplica a N seleccionados»", menu.includes("Aplica a") && menu.includes("seleccionados"));
  check("S2: sin emoji de colores", !EMOJI.test(menu));
  check("S2: «Centrar en mapa» ya no está (lo cubre la mira de la fila / Alt+clic)", !menu.includes("Centrar en mapa") && app.includes('locate.className = "row-locate"'));
  check("S2: el menú usa el juego de íconos de línea (addMenuBtn)", menu.includes("addMenuBtn("));
  check("S2: conserva el historial del cambio de tipo (beginHistory)", menu.includes("beginHistory("));
}

// --- S3 aviso de Eliminar con «Deshacer» --------------------------------------------------------
{
  const del = extractFn("deleteIndices");
  check("S3: el aviso de Eliminar ofrece «Deshacer»", del.includes("Deshacer"));
  check("S3: «Deshacer» corre performUndo (el mismo de Ctrl+Z)", /Deshacer[\s\S]*performUndo/.test(del));
  check("S3: sigue sin confirmar el borrado de una fila y confirma el de varias", del.includes("indices.length > 1 && !w.confirm("));
  check("S3: un solo dueño del deshacer (una sola restauración con { undo: true })", (app.match(/\{ undo: true \}/g) || []).length === 1);

  const src = extractFn("showToast");
  check("S3: showToast acepta una acción", /function showToast\(msg, isError = false, action/.test(src));
  if (src) {
    const mkEl = (tag, cls, text, parent) => {
      const node = { tag, cls, children: [], _text: text, onclick: null, className: cls, type: "" };
      Object.defineProperty(node, "textContent", { get() { return this._text; }, set(v) { this._text = v; this.children = []; } });
      if (parent) parent.children.push(node);
      return node;
    };
    const classes = new Set();
    const toastEl = mkEl("div", "toast", "", null);
    toastEl.classList = { add: (c) => classes.add(c), remove: (c) => classes.delete(c) };
    let undone = 0;
    const ctx = vm.createContext({
      el: mkEl, toastEl, toastTimer: 0, w: { clearTimeout() {}, setTimeout: () => 1 }, performUndo: () => { undone++; }
    });
    try {
      vm.runInContext(`${src}; globalThis.showToast = showToast;`, ctx);
      ctx.showToast("Eliminados 1 elemento(s).", false, { label: "Deshacer", run: ctx.performUndo });
      const b = toastEl.children[0];
      check("S3: el aviso crea un botón «Deshacer»", Boolean(b) && b.tag === "button" && b.textContent === "Deshacer");
      if (b && b.onclick) b.onclick({});
      check("S3: pulsar «Deshacer» ejecuta la acción una vez", undone === 1, String(undone));
      ctx.showToast("otro aviso");
      check("S3: un aviso común no arrastra el botón anterior", toastEl.children.length === 0);
    } catch (err) { check("S3: showToast se ejecuta en vm", false, String(err.message || err)); }
  }
  check("S3: el botón del aviso recibe clics (pointer-events)", /toast[^{]*action[^{]*\{[^}]*pointer-events:\s*auto/.test(styles.replace(/\\n/g, "\n")));
}

// --- S4 menús Vista y Archivo -----------------------------------------------------------------
{
  const vista = onclickBody("btnVista");
  check("S4: menú Vista existe", vista.length > 0);
  check("S4: «Pines de postes» alineado como los demás (atajo en la columna de atajos, no en la etiqueta)",
    !vista.includes("Pines de postes (H)") && /label: "Pines de postes", hint: "H"/.test(vista));
  check("S4: «Vista tabla» igual (atajo V en la columna de atajos)", /label: "Vista tabla", hint: "V"/.test(vista));
  check("S4: el tercer grupo (Red / Zonas / Base) tiene encabezado", /kind: "title"[^}]*\},\s*\n\s*\{ label: "Red"/.test(vista));

  const arch = onclickBody("btnArchivo");
  check("S4: menú Archivo existe", arch.length > 0);
  check("S4: ítems deshabilitados dicen por qué (why)", /opts\.why/.test(app) && arch.includes("Sin puntos para exportar"));
  check("S4: Deshacer deshabilitado también dice por qué", arch.includes("Sin cambios para deshacer"));
  check("S4: «Info» va en su propio grupo rotulado, al final", /pop-sep[^\n]*\n\s*el\("div", "pop-title", "[^"]+", pop\);\s*\n\s*addMenuBtn\(pop, "[a-z]+", "Info /.test(arch));
}

// --- S5 botones sólo de ícono: title Y aria-label ----------------------------------------------
{
  const lines = app.split("\n");
  const ICON_CLASSES = ["icon-btn", "swatch", "legend-close", "legend-head", "sync-cancel"];
  const isGlyph = (txt) => {
    const lits = [...txt.matchAll(/"([^"]*)"/g)].map((m) => m[1]);
    return lits.length > 0 && lits.every((l) => l.length > 0 && !/[A-Za-zÀ-ÿ0-9]/.test(l)) && !/\$\{/.test(txt) && !txt.includes("+") && !txt.includes("replace");
  };
  const missing = [];
  let seen = 0;
  lines.forEach((line, i) => {
    const m = line.match(/(?:const|let)\s+(\w+)\s*=\s*el\("button",\s*([^,]+),\s*([^,)]+)/);
    if (!m) return;
    const [, v, cls, txt] = m;
    if (cls.includes("pop-item")) return;
    const win = lines.slice(i, i + 16).join("\n");
    const emptyLabelIcon = new RegExp(`setBtn\\(${v},\\s*"\\w+",\\s*""`).test(win) || win.includes(`${v}.innerHTML = iconHtml(`);
    const iconOnly = isGlyph(txt) || ICON_CLASSES.some((c) => cls.includes(c)) || (txt.trim() === '""' && emptyLabelIcon);
    if (!iconOnly) return;
    seen++;
    const hasTitle = win.includes(`labelBtn(${v},`) || win.includes(`${v}.title`) || win.includes(`${v}.setAttribute("title"`);
    const hasAria = win.includes(`labelBtn(${v},`) || win.includes(`${v}.setAttribute("aria-label"`);
    if (!hasTitle || !hasAria) missing.push(`${i + 1} ${v} (${hasTitle ? "" : "title "}${hasAria ? "" : "aria-label"})`.trim());
  });
  check("S5: el detector encuentra botones sólo de ícono (no está vacío)", seen >= 20, String(seen));
  check("S5: todo botón sólo de ícono tiene title y aria-label", missing.length === 0, missing.join("; "));
  check("S5: un solo dueño de rotulado (labelBtn)", /const labelBtn = \(btn, text\) =>/.test(app));
}

if (failures) { console.error(`\n${failures} falla(s)`); process.exit(1); }
console.log("ui-polish-check verde");
