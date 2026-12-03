#!/usr/bin/env node
// Render real del cajón de la tabla: ¿la esquina de arrastre se VE y no está tapada? Y la
// interacción de filas (R23): clic simple = selección suave, Ctrl/Shift = casillas, doble clic
// en la esquina = vista compacta, filas sin selección de texto.
// Los chequeos estáticos del cajón pasaron con la agarradera invisible; éste mide el DOM
// renderizado y deja capturas (fuera del repo) en %LOCALAPPDATA%/gnat-exp/drawer-grip.
//
// Uso: node tools/harness/ui-drawer-check.mjs <ruta-al-build>   (sólo lectura sobre GNAT)
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { cleanupStaleBrowsers, detectBrowser, evaluate, launch, newPage } from './cdp.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const config = JSON.parse(fs.readFileSync(path.join(HERE, 'config.json'), 'utf8'));
const buildDir = process.argv[2] ?? config.extensionDir;
const profileDir = config.profileDir ?? path.join(process.env.LOCALAPPDATA ?? '', 'gnat-harness', 'profile');
const outDir = path.join(process.env.LOCALAPPDATA ?? '.', 'gnat-exp', 'drawer-grip');
fs.mkdirSync(outDir, { recursive: true });

const OPEN_MAP = `
const findNode = (rx) => [...document.querySelectorAll('.x-tree-node-text')].find((el) => rx.test(el.textContent.trim()));
const apps = findNode(/^aplicaciones$/i);
if (apps) { let c = apps; for (let i = 0; i < 6 && c; i += 1) { if (c.querySelector && c.querySelector('.x-tree-expander')) break; c = c.parentElement; }
  const ex = c ? c.querySelector('.x-tree-expander') : null; (ex || apps).click(); await new Promise((r) => setTimeout(r, 2000)); }
const mapa = findNode(/^mapas?$/i); if (!mapa) return { error: 'no Mapas' };
mapa.click(); await new Promise((r) => setTimeout(r, 9000));
return { ready: Boolean(document.querySelector('iframe#content')) };`;

const PROBE = (compact) => `
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const frame = document.querySelector('iframe#content');
const doc = frame ? frame.contentDocument : null;
const host = (doc && doc.getElementById('centrality-v10-host')) || document.getElementById('centrality-v10-host');
const sh = host && host.shadowRoot; if (!sh) return { error: 'sin shadowRoot' };
const start = [...sh.querySelectorAll('button')].find((x) => /Empezar en mapa vac/i.test(x.textContent || ''));
if (start) { start.click(); await wait(900); }
const btn = sh.querySelector('button[title^="Vista compacta"]');
const pressed = btn ? btn.getAttribute('aria-pressed') === 'true' : null;
if (${compact} !== pressed) { if (!btn) return { error: 'sin botón compacta' }; btn.click(); await wait(900); }
const grip = sh.querySelector('.table-grip'); const drawer = sh.querySelector('.drawer');
if (!grip || !drawer) return { error: 'sin grip o drawer', grip: Boolean(grip), drawer: Boolean(drawer) };
const r = (e) => { const b = e.getBoundingClientRect(); return { x: b.x, y: b.y, w: b.width, h: b.height }; };
const cs = getComputedStyle(grip);
const gr = grip.getBoundingClientRect();
const mid = sh.elementFromPoint(gr.x + gr.width / 2, gr.y + gr.height / 2);
const fr = frame ? frame.getBoundingClientRect() : { x: 0, y: 0 };
return { compact: ${compact}, iframeOffset: { x: fr.x, y: fr.y }, drawer: r(drawer), grip: r(grip),
  gripStyle: { display: cs.display, visibility: cs.visibility, opacity: cs.opacity, background: cs.backgroundColor, cursor: cs.cursor, hidden: grip.hidden },
  cornerOk: Math.round(gr.width) === 14 && Math.round(gr.height) === 14 && cs.cursor === 'nesw-resize',
  elementAtGripCenter: mid ? mid.tagName + '.' + String(mid.className) : null,
  gripIsTopmost: mid === grip, drawerWidth: drawer.getBoundingClientRect().width };`;

// R23 — interacción de filas con datos sintéticos (sin datos reales), vía el flujo «Pegar tabla».
const INTERACT = `
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const NL = String.fromCharCode(10), TAB = String.fromCharCode(9);
const frame = document.querySelector('iframe#content');
const doc = frame ? frame.contentDocument : null;
const host = (doc && doc.getElementById('centrality-v10-host')) || document.getElementById('centrality-v10-host');
const sh = host && host.shadowRoot; if (!sh) return { error: 'sin shadowRoot' };
const win = frame ? frame.contentWindow : window;
const btn = (rx) => [...sh.querySelectorAll('button')].find((b) => rx.test(b.textContent || ''));
const arch = btn(/^Archivo$/i) || sh.querySelector('.topbar .chip');
if (arch) { arch.click(); await wait(400); }
const paste = btn(/Pegar tabla|c[oó]digos desde Excel/i);
if (!paste) return { error: 'sin opcion Pegar tabla' };
paste.click(); await wait(700);
const ta = sh.querySelector('.modal-card textarea');
if (!ta) return { error: 'sin textarea del wizard' };
ta.value = [['N°', 'Código', 'Latitud', 'Longitud'].join(TAB), ['1', 'F000001', ['-33', '4500'].join('.'), ['-70', '6500'].join('.')].join(TAB), ['2', 'F000002', ['-33', '4505'].join('.'), ['-70', '6505'].join('.')].join(TAB), ['3', 'F000003', ['-33', '4510'].join('.'), ['-70', '6510'].join('.')].join(TAB)].join(NL);
ta.dispatchEvent(new Event('input', { bubbles: true })); await wait(600);
const add = btn(/Agregar a tabla/i);
if (!add) return { error: 'sin boton Agregar a tabla' };
add.click(); await wait(1600);

const rows = () => [...sh.querySelectorAll('.table-wrap tbody tr')].filter((tr) => tr.querySelector('input[type=checkbox]'));
const bar = () => sh.querySelector('.ctx-bar');
const barHidden = () => { const b = bar(); return !b || b.classList.contains('hidden'); };
const checks = () => rows().map((tr) => tr.querySelector('input[type=checkbox]').checked);
const click = async (i, mods = {}) => { rows()[i].dispatchEvent(new win.MouseEvent('click', { bubbles: true, cancelable: true, ...mods })); await wait(300); };
const out = { rowsLoaded: rows().length, steps: [] };
const step = (name, ok, value) => out.steps.push({ name, ok: Boolean(ok), value });
if (rows().length !== 3) return { ...out, error: 'no se cargaron 3 filas', toast: (sh.querySelector('.toast') || {}).innerText };

const tr0 = rows()[0];
step('fila: user-select none', getComputedStyle(tr0).userSelect === 'none', getComputedStyle(tr0).userSelect);
const md = (mods) => { const ev = new win.MouseEvent('mousedown', { bubbles: true, cancelable: true, ...mods }); rows()[0].querySelector('td:nth-child(3)').dispatchEvent(ev); return ev.defaultPrevented; };
step('mousedown con Shift cancelado (sin selección de texto)', md({ shiftKey: true }) === true, 'prevented');
step('mousedown simple no cancelado', md({}) === false, 'not prevented');

await click(0);
step('clic simple fila 1: casilla sin marcar', JSON.stringify(checks()) === '[false,false,false]', JSON.stringify(checks()));
step('clic simple fila 1: sombreado de selección suave (clase focused)', rows()[0].classList.contains('focused'), rows()[0].className);
step('clic simple fila 1: barra de selección oculta', barHidden(), String(bar() && bar().className));

await click(1, { ctrlKey: true });
step('Ctrl+clic fila 2: casilla marcada, fila 1 sigue sin marcar', JSON.stringify(checks()) === '[false,true,false]', JSON.stringify(checks()));
step('Ctrl+clic fila 2: barra visible', !barHidden(), String(bar() && bar().className));

await click(0);
step('clic simple no borra casillas ya marcadas', JSON.stringify(checks()) === '[false,true,false]' && !barHidden(), JSON.stringify(checks()));

await click(2, { shiftKey: true });
step('Shift+clic fila 3: rango desde la fila 1 (ancla = último clic) marcado', JSON.stringify(checks()) === '[true,true,true]', JSON.stringify(checks()));

const loc = rows()[1].querySelector('.row-locate');
step('botón de mira con tooltip', loc && loc.title === 'Centrar en el mapa (Alt+clic)', loc && loc.title);
const before = JSON.stringify(checks());
if (loc) { loc.dispatchEvent(new win.MouseEvent('click', { bubbles: true, cancelable: true })); await wait(300); }
step('la mira no cambia la selección', JSON.stringify(checks()) === before, JSON.stringify(checks()));

const compactBtn = sh.querySelector('button[title^="Vista compacta"]');
const grip = sh.querySelector('.table-grip');
const p0 = compactBtn.getAttribute('aria-pressed');
grip.dispatchEvent(new win.MouseEvent('dblclick', { bubbles: true, cancelable: true })); await wait(700);
const p1 = sh.querySelector('button[title^="Vista compacta"]').getAttribute('aria-pressed');
step('doble clic en la esquina alterna la compacta', p0 !== p1, p0 + ' -> ' + p1);
sh.querySelector('.table-grip').dispatchEvent(new win.MouseEvent('dblclick', { bubbles: true, cancelable: true })); await wait(700);
const p2 = sh.querySelector('button[title^="Vista compacta"]').getAttribute('aria-pressed');
step('segundo doble clic vuelve a la vista anterior', p2 === p0, p1 + ' -> ' + p2);
return out;`;

const browser = await launch({ browserPath: config.browserPath ?? detectBrowser(), profileDir, headless: config.headless ?? true, ignoreCertificateErrors: config.ignoreCertificateErrors ?? false });
let exitCode = 0;
try {
  const page = await newPage(browser.connection, config.startUrl);
  for (let i = 0; i < 60; i += 1) {
    if (await evaluate(browser.connection, page.sessionId, "return Boolean(document.querySelector('#app-header'))")) break;
    await new Promise((r) => setTimeout(r, 500));
  }
  const opened = await evaluate(browser.connection, page.sessionId, OPEN_MAP);
  if (!opened?.ready) throw new Error(`el mapa no abrió: ${JSON.stringify(opened)}`);
  const background = fs.readFileSync(path.join(buildDir, 'background.js'), 'utf8');
  const m = background.match(/files:\s*\[([^\]]*)\]/);
  const files = m ? [...m[1].matchAll(/"([^"]+\.js)"/g)].map((x) => x[1]) : null;
  if (!files?.length) throw new Error('background.js sin lista de archivos');
  for (const f of files) await evaluate(browser.connection, page.sessionId, fs.readFileSync(path.join(buildDir, f), 'utf8'));
  await new Promise((r) => setTimeout(r, 1200));
  const results = [];
  for (const compact of [false, true]) {
    const res = await evaluate(browser.connection, page.sessionId, PROBE(compact));
    if (res && !res.error) {
      const d = res.drawer, o = res.iframeOffset;
      const clip = { x: Math.max(0, d.x + o.x - 40), y: Math.max(0, d.y + o.y - 10), width: d.w + 80, height: Math.min(d.h + 20, 900), scale: 1 };
      const shot = await browser.connection.send('Page.captureScreenshot', { format: 'png', clip }, page.sessionId);
      const file = path.join(outDir, `drawer-${compact ? 'compacta' : 'normal'}.png`);
      fs.writeFileSync(file, Buffer.from(shot.data, 'base64'));
      res.screenshot = file;
    }
    results.push(res);
  }
  const interact = await evaluate(browser.connection, page.sessionId, INTERACT);
  console.log(JSON.stringify({ build: buildDir, results, interact }, null, 2));
  if (results.some((x) => !x || x.error || !x.gripIsTopmost || !x.cornerOk)) exitCode = 1;
  if (!interact || interact.error || interact.steps.some((x) => !x.ok)) exitCode = 1;
} catch (error) {
  console.log(JSON.stringify({ build: buildDir, ok: false, error: String(error.message ?? error) }, null, 2));
  exitCode = 1;
} finally {
  try { browser.close?.(); } catch {}
  cleanupStaleBrowsers(profileDir);
}
process.exit(exitCode);
