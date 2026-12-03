#!/usr/bin/env node
// Render real del pulido de la interfaz (R25a · S1-S5), en la página real de GNAT (sólo lectura sobre GNAT).
// Datos sintéticos (F000001-F000003, coordenadas inventadas) cargados por el flujo «Pegar tabla»; sin capturas.
// Mide el DOM renderizado:
//   S1 con 3 filas marcadas la barra de selección no toca la última fila visible ni la esquina, la tabla se
//      achica mientras la barra está (no se superpone), todos sus botones llevan rótulo y comparten estilo;
//   S2 el menú contextual (clic derecho dentro de la selección) trae el orden pedido, sin emoji y con «Aplica a N seleccionados»;
//   S3 Eliminar una fila deja un aviso con «Deshacer» que devuelve la fila;
//   S5 todo botón sólo de ícono renderizado tiene title y aria-label.
// Modelado sobre ui-drawer-check.mjs (mismo arranque CDP y mismo flujo de datos).
//
// Uso: node tools/harness/ui-polish-render-check.mjs <ruta-al-build>
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { cleanupStaleBrowsers, detectBrowser, evaluate, launch, newPage } from './cdp.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const config = JSON.parse(fs.readFileSync(path.join(HERE, 'config.json'), 'utf8'));
const buildDir = process.argv[2] ?? config.extensionDir;
const profileDir = config.profileDir ?? path.join(process.env.LOCALAPPDATA ?? '', 'gnat-harness', 'profile');

const OPEN_MAP = `
const findNode = (rx) => [...document.querySelectorAll('.x-tree-node-text')].find((el) => rx.test(el.textContent.trim()));
const apps = findNode(/^aplicaciones$/i);
if (apps) { let c = apps; for (let i = 0; i < 6 && c; i += 1) { if (c.querySelector && c.querySelector('.x-tree-expander')) break; c = c.parentElement; }
  const ex = c ? c.querySelector('.x-tree-expander') : null; (ex || apps).click(); await new Promise((r) => setTimeout(r, 2000)); }
const mapa = findNode(/^mapas?$/i); if (!mapa) return { error: 'no Mapas' };
mapa.click(); await new Promise((r) => setTimeout(r, 9000));
return { ready: Boolean(document.querySelector('iframe#content')) };`;

const POLISH = `
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const NL = String.fromCharCode(10), TAB = String.fromCharCode(9);
const frame = document.querySelector('iframe#content');
const doc = frame ? frame.contentDocument : null;
const host = (doc && doc.getElementById('centrality-v10-host')) || document.getElementById('centrality-v10-host');
const sh = host && host.shadowRoot; if (!sh) return { error: 'sin shadowRoot' };
const win = frame ? frame.contentWindow : window;
const start = [...sh.querySelectorAll('button')].find((x) => /Empezar en mapa vac/i.test(x.textContent || ''));
if (start) { start.click(); await wait(900); }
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
const barVisible = () => { const b = bar(); return Boolean(b) && !b.classList.contains('hidden') && getComputedStyle(b).display !== 'none'; };
const click = async (i, mods = {}) => { rows()[i].dispatchEvent(new win.MouseEvent('click', { bubbles: true, cancelable: true, ...mods })); await wait(300); };
const inter = (a, b) => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
const out = { rowsLoaded: rows().length, steps: [] };
const step = (name, ok, value) => out.steps.push({ name, ok: Boolean(ok), value });
if (rows().length !== 3) return { ...out, error: 'no se cargaron 3 filas', toast: (sh.querySelector('.toast') || {}).innerText };
const closePops = () => sh.querySelectorAll('.popover').forEach((p) => p.remove());
const EMOJI = new RegExp(String.fromCharCode(92) + 'p{Extended_Pictographic}', 'u');
sh.querySelectorAll('.legend').forEach((l) => l.classList.add('hidden'));
closePops();

// S1 — tres filas marcadas (clic + Shift+clic en la última)
await click(0); await click(2, { shiftKey: true });
step('S1: 3 filas marcadas', rows().every((tr) => tr.querySelector('input[type=checkbox]').checked), String(rows().length));
step('S1: la barra de selección está visible', barVisible(), String(bar() && bar().className));
if (barVisible()) {
  const br = bar().getBoundingClientRect();
  const wrapEl = sh.querySelector('.table-wrap'); const wr = wrapEl.getBoundingClientRect();
  const gr = sh.querySelector('.table-grip').getBoundingClientRect();
  // la parte VISIBLE de cada fila es su rectángulo recortado por el de la tabla (el resto queda tras el desplazamiento)
  const clip = (r) => ({ x: r.x, width: r.width, top: Math.max(r.top, wr.top), bottom: Math.min(r.bottom, wr.bottom), y: Math.max(r.top, wr.top), height: Math.min(r.bottom, wr.bottom) - Math.max(r.top, wr.top) });
  const visibleRows = rows().map((tr) => clip(tr.getBoundingClientRect())).filter((r) => r.height > 0);
  const last = visibleRows[visibleRows.length - 1];
  step('S1: la barra no toca la última fila visible', Boolean(last) && !inter(br, last), JSON.stringify({ bar: [br.top, br.bottom], last: last && [last.top, last.bottom] }));
  step('S1: la barra no toca la esquina', !inter(br, gr), JSON.stringify({ bar: [br.x, br.y, br.width, br.height], grip: [gr.x, gr.y] }));
  step('S1: la tabla termina donde empieza la barra (se achica, no se superpone)', wr.bottom <= br.top + 0.5, JSON.stringify({ tableBottom: wr.bottom, barTop: br.top }));
  const buttons = [...bar().querySelectorAll('button')];
  const texts = buttons.map((b) => (b.textContent || '').trim());
  step('S1: botones rotulados: Asignar zona, Estado, Vincular apertura, Más, Limpiar selección',
    ['Asignar zona', 'Estado', 'Vincular apertura', 'Más', 'Limpiar selección'].every((t) => texts.some((x) => x.startsWith(t))), JSON.stringify(texts));
  step('S1: todos los botones de la barra tienen texto', buttons.every((b) => /[A-Za-zÀ-ÿ]{3}/.test(b.textContent || '')), JSON.stringify(texts));
  const bgs = new Set(buttons.map((b) => getComputedStyle(b).backgroundColor));
  step('S1: un solo estilo (mismo fondo en todos los botones)', bgs.size === 1, JSON.stringify([...bgs]));
  step('S1: «Vincular apertura» sin ✕', !texts.some((x) => /Vincular/.test(x) && x.includes('✕')), JSON.stringify(texts));
}

// S2 — clic derecho sobre una fila de la selección
rows()[1].dispatchEvent(new win.MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 200, clientY: 200 })); await wait(500);
{
  const pop = sh.querySelector('.popover');
  step('S2: abre el menú contextual', Boolean(pop), '');
  if (pop) {
    const kids = [...pop.children];
    const head = (kids.find((k) => k.classList.contains('pop-title')) || {}).textContent || '';
    const titles = kids.filter((k) => k.classList.contains('pop-title')).map((k) => k.textContent.trim());
    const items = kids.filter((k) => k.tagName === 'BUTTON').map((k) => k.textContent.trim());
    step('S2: cabecera con el código', /F00000\\d/.test(head), head);
    step('S2: «Aplica a 3 seleccionados» con 3 filas marcadas', titles.some((t) => /Aplica a 3 seleccionados/.test(t)), JSON.stringify(titles));
    const idx = ['Detalles', 'Estado', 'Zona', 'Marcar como apertura', 'Sincronizar con GNAT', 'Color de referencia', 'Eliminar'].map((t) => items.findIndex((x) => x.startsWith(t)));
    step('S2: orden Detalles, Estado, Zona, Apertura, Sincronizar, Color, Eliminar', idx.every((v, i) => v >= 0 && (i === 0 || v > idx[i - 1])), JSON.stringify(items));
    step('S2: Eliminar es lo último', items[items.length - 1].startsWith('Eliminar'), items[items.length - 1]);
    const lastBtn = kids.filter((k) => k.tagName === 'BUTTON').pop();
    step('S2: Eliminar va separado por un divisor', lastBtn.previousElementSibling && lastBtn.previousElementSibling.classList.contains('pop-sep'), '');
    step('S2: sin emoji en el menú', !EMOJI.test(pop.textContent), pop.textContent.slice(0, 200));
    step('S2: los ítems llevan ícono de línea (svg)', kids.filter((k) => k.tagName === 'BUTTON').every((k) => k.querySelector('svg')), '');
    step('S2: sin «Centrar en mapa» (la mira de la fila lo cubre)', !items.some((x) => /Centrar en mapa/.test(x)) && Boolean(rows()[1].querySelector('.row-locate')), '');
  }
  closePops();
}

// S1 — Limpiar selección; S2 con una sola fila (sin «Aplica a»)
{ const clr = bar() && [...bar().querySelectorAll('button')].find((b) => /Limpiar selecci/.test(b.textContent || '')); if (clr) clr.click(); await wait(400); }
step('S1: «Limpiar selección» vacía la selección y oculta la barra', !barVisible() && rows().every((tr) => !tr.querySelector('input[type=checkbox]').checked), '');
const before = rows().length;
rows()[2].dispatchEvent(new win.MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 260, clientY: 240 })); await wait(500);
{
  const pop = sh.querySelector('.popover');
  step('S2: con una sola fila no hay «Aplica a N»', Boolean(pop) && !/Aplica a/.test(pop.textContent), pop ? pop.textContent.slice(0, 80) : 'sin menú');
  const del = pop && [...pop.querySelectorAll('button')].find((b) => /^Eliminar/.test(b.textContent.trim()));
  if (!del) return { ...out, error: 'sin ítem Eliminar' };
  del.click(); await wait(600);
}
// S3 — aviso con «Deshacer»
{
  const toast = sh.querySelector('.toast');
  const undo = toast && [...toast.querySelectorAll('button')].find((b) => /^Deshacer$/.test(b.textContent.trim()));
  step('S3: Eliminar una fila no pide confirmación y deja la tabla con una fila menos', rows().length === before - 1, String(rows().length));
  step('S3: el aviso tiene un botón «Deshacer»', Boolean(undo), toast ? toast.textContent : 'sin aviso');
  if (undo) {
    undo.click(); await wait(1200);
    const codes = rows().map((tr) => tr.textContent);
    step('S3: «Deshacer» devuelve la fila', rows().length === before && codes.some((t) => t.includes('F000003')), String(rows().length));
  }
}

// S5 — todo botón sólo de ícono renderizado: title y aria-label
{
  closePops();
  const all = [...sh.querySelectorAll('button')];
  const iconOnly = all.filter((b) => !/[A-Za-zÀ-ÿ0-9]/.test(b.textContent || ''));
  const bad = iconOnly.filter((b) => !(b.getAttribute('title') || '').trim() || !(b.getAttribute('aria-label') || '').trim()).map((b) => String(b.className) + '|' + (b.getAttribute('title') || '') + '|' + (b.getAttribute('aria-label') || ''));
  step('S5: hay botones sólo de ícono (el chequeo mide algo)', iconOnly.length >= 4, String(iconOnly.length));
  step('S5: todos tienen title y aria-label', bad.length === 0, JSON.stringify(bad));
}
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
  const res = await evaluate(browser.connection, page.sessionId, POLISH);
  const failed = (res?.steps ?? []).filter((x) => !x.ok);
  console.log(JSON.stringify({ build: buildDir, steps: res?.steps?.length ?? 0, error: res?.error, failed }, null, 2));
  if (!res || res.error || failed.length) exitCode = 1;
} catch (error) {
  console.log(JSON.stringify({ build: buildDir, ok: false, error: String(error.message ?? error) }, null, 2));
  exitCode = 1;
} finally {
  try { browser.close?.(); } catch {}
  cleanupStaleBrowsers(profileDir);
}
process.exit(exitCode);
