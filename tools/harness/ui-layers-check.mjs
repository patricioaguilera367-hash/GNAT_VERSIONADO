#!/usr/bin/env node
// Capas de la interfaz con ENTRADA REAL (R27 · S1-S3), en la página real de GNAT (sólo lectura sobre GNAT).
// Datos sintéticos (F000001-F000007, coordenadas inventadas y armadas sin decimales literales), cargados por «Pegar tabla».
// Usa Input.dispatchMouseEvent / Input.dispatchKeyEvent (no eventos sintéticos) y comprueba:
//   (1) un popover de filtro se cierra con un clic real sobre una fila, la mira, el encabezado, la Vista tabla, el mapa,
//       la barra superior; otro desplegable lo reemplaza y el mismo botón alterna;
//   (2) Esc con un popover abierto no toca la selección; (3) Esc cierra una capa por vez, en orden inverso a la apertura;
//   (4) Esc con un popover abierto no termina el modo polígono.
// Modelado sobre ui-structure-render-check.mjs (mismo arranque CDP y mismo flujo de datos).
//
// Uso: node tools/harness/ui-layers-check.mjs <ruta-al-build>
import fs from "node:fs";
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


const DATA = `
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
// Siete puntos sintéticos en dos lotes (zona D y zona T). Coordenadas inventadas, armadas sin decimales literales.
const coord = (i) => [['-33', String(4500 + i * 5)].join('.'), ['-70', String(6500 + i * 5)].join('.')];
const batch = async (zone, items) => {
  const arch = btn(/^Archivo$/i); if (!arch) return 'sin Archivo (zona ' + zone + ')';
  arch.click(); await wait(600);
  const paste = btn(/Pegar tabla|c[oó]digos desde Excel/i); if (!paste) return 'sin Pegar tabla (zona ' + zone + '; botones: ' + [...sh.querySelectorAll('button')].map((b) => b.textContent.trim()).filter(Boolean).slice(0, 14).join(' | ') + ')';
  paste.click(); await wait(700);
  const ta = sh.querySelector('.modal-card textarea'); if (!ta) return 'sin textarea';
  const sel = [...sh.querySelectorAll('.modal-card select')].find((s) => [...s.options].some((o) => /Sin zona/.test(o.textContent)));
  if (!sel) return 'sin selector de zona';
  sel.value = zone; sel.dispatchEvent(new Event('change', { bubbles: true }));
  const lines = [['N°', 'Código', 'Latitud', 'Longitud', 'Supervisor', 'Estado'].join(TAB)];
  items.forEach(([n, code, sup, st]) => { const c = coord(n); lines.push([String(n), code, c[0], c[1], sup, st].join(TAB)); });
  ta.value = lines.join(NL);
  ta.dispatchEvent(new Event('input', { bubbles: true })); await wait(700);
  const add = btn(/Agregar a tabla/i); if (!add) return 'sin Agregar a tabla';
  add.click(); await wait(1600);
  return '';
};
let err = await batch('D', [[1, 'F000001', 'César Castro', 'Pendiente'], [2, 'F000002', 'César Castro', 'Pendiente'], [3, 'F000003', 'Tomás Lemunao', 'Ejecutado'], [4, 'F000004', 'Tomás Lemunao', 'Ejecutado']]);
if (err) return { error: err };
err = await batch('T', [[5, 'F000005', 'Tomás Lemunao', 'Pendiente'], [6, 'F000006', 'Ricardo Díaz', 'Ejecutado'], [7, 'F000007', 'Ricardo Díaz', 'Pendiente']]);
if (err) return { error: err };
return { ok: true };`;

// Utilidades dentro de la página (ShadowRoot de GNAT). Las coordenadas se devuelven en píxeles de la página superior
// (desplazamiento del iframe incluido) para usarlas con Input.dispatchMouseEvent: eventos de entrada REALES, no sintéticos.
const PRE = `
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const frame = document.querySelector('iframe#content');
const doc = frame ? frame.contentDocument : null;
const host = (doc && doc.getElementById('centrality-v10-host')) || document.getElementById('centrality-v10-host');
const sh = host && host.shadowRoot; if (!sh) return { error: 'sin shadowRoot' };
const off = frame ? frame.getBoundingClientRect() : { left: 0, top: 0 };
const q = (s) => sh.querySelector(s);
const qa = (s) => [...sh.querySelectorAll(s)];
const btnT = (rx, root) => [...(root || sh).querySelectorAll('button')].find((b) => rx.test(b.textContent.trim()));
const dd = (t) => qa('.filter-dd .fbtn').find((b) => b.textContent.trim().startsWith(t));
const rows = () => qa('.table-wrap tbody tr').filter((tr) => tr.querySelector('input[type=checkbox]'));
const checked = () => rows().filter((tr) => tr.querySelector('input[type=checkbox]').checked).length;
// Centro de un elemento más una comprobación: el punto realmente cae sobre él (o un descendiente).
const P = (el) => {
  if (!el) return null;
  el.scrollIntoView({ block: "nearest" });
  const r = el.getBoundingClientRect();
  // Un popover abierto puede tapar parte del elemento: se prueba el centro y luego una grilla hasta hallar un punto que lo toque de verdad.
  const cand = [[1, 2]];
  for (let fy = 1; fy < 6; fy += 1) for (let fx = 1; fx < 12; fx += 1) cand.push([fx / 12 * 2, fy / 6 * 2]);
  for (const [kx, ky] of cand) {
    const cx = Math.round(r.left + r.width * kx / 2), cy = Math.round(r.top + r.height * ky / 2);
    const hit = sh.elementFromPoint(cx, cy);
    if (hit && (el === hit || el.contains(hit))) return { x: Math.round(off.left + cx), y: Math.round(off.top + cy), hit: true };
  }
  return { x: 0, y: 0, hit: false };
};
const ANY = (els) => { for (const e of els) { const p = P(e); if (p && p.hit) return p; } return { x: 0, y: 0, hit: false }; };
// Un punto libre dentro de un contenedor (que no caiga sobre un botón o campo): se recorre una grilla.
const FREE = (el) => {
  if (!el) return null;
  const r = el.getBoundingClientRect();
  for (let fy = 1; fy < 8; fy += 1) for (let fx = 1; fx < 20; fx += 1) {
    const cx = Math.round(r.left + r.width * fx / 20), cy = Math.round(r.top + r.height * fy / 8);
    if (sh.elementFromPoint(cx, cy) === el) return { x: Math.round(off.left + cx), y: Math.round(off.top + cy), hit: true };
  }
  return { x: 0, y: 0, hit: false };
};
// Un punto sobre el mapa (el visor de OpenLayers) que no esté tapado por la interfaz de GNAT.
const MAPPT = () => {
  const v = doc.querySelector('.ol-viewport'); if (!v) return { x: 0, y: 0, hit: false };
  const r = v.getBoundingClientRect();
  for (let fy = 1; fy < 10; fy += 1) for (let fx = 1; fx < 24; fx += 1) {
    const cx = Math.round(r.left + r.width * fx / 24), cy = Math.round(r.top + r.height * fy / 10);
    const h = doc.elementFromPoint(cx, cy);
    if (h && v.contains(h)) return { x: Math.round(off.left + cx), y: Math.round(off.top + cy), hit: true };
  }
  return { x: 0, y: 0, hit: false };
};
const popCount = () => qa('.popover').length;
const modalUp = () => Boolean(q('.modal-backdrop:not(.hidden) .modal-card'));
`;

const browser = await launch({ browserPath: config.browserPath ?? detectBrowser(), profileDir, headless: config.headless ?? true, ignoreCertificateErrors: config.ignoreCertificateErrors ?? false });
let exitCode = 0;
try {
  const page = await newPage(browser.connection, config.startUrl);
  const send = (method, params) => browser.connection.send(method, params, page.sessionId);
  await send('Emulation.setDeviceMetricsOverride', { width: 1600, height: 900, deviceScaleFactor: 1, mobile: false });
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
  const loaded = await evaluate(browser.connection, page.sessionId, DATA);
  if (loaded?.error) throw new Error(`carga de datos: ${loaded.error}`);

  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const ev = (js) => evaluate(browser.connection, page.sessionId, PRE + js);
  // Entrada real: mover, apretar y soltar el botón izquierdo (el mismo orden que un humano).
  const click = async (p) => {
    await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: p.x, y: p.y, button: 'none' });
    await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: p.x, y: p.y, button: 'left', buttons: 1, clickCount: 1 });
    await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: p.x, y: p.y, button: 'left', buttons: 0, clickCount: 1 });
    await wait(450);
  };
  const esc = async () => {
    const k = { key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27, nativeVirtualKeyCode: 27 };
    await send('Input.dispatchKeyEvent', { type: 'rawKeyDown', ...k });
    await send('Input.dispatchKeyEvent', { type: 'keyUp', ...k });
    await wait(450);
  };
  const steps = [];
  const step = (name, ok, value) => steps.push({ name, ok: Boolean(ok), value });
  const at = async (expr) => {
    const p = await ev(expr.startsWith("ANY(") ? `return ${expr};` : `return P(${expr});`);
    if (!p || !p.hit) throw new Error('punto no alcanzable: ' + expr + ' → ' + JSON.stringify(p));
    return p;
  };
  const atFree = async (expr) => {
    const p = await ev(`return FREE(${expr});`);
    if (!p || !p.hit) throw new Error('sin punto libre en ' + expr);
    return p;
  };
  // Estado limpio entre grupos: sin popovers, sin Vista tabla, sin ventana, sin selección ni modo de mapa.
  const reset = async () => {
    await ev(`qa('.popover').forEach((p) => p.remove()); return 0;`);
    for (let i = 0; i < 4; i += 1) {
      const s = await ev(`return { tv: Boolean(q('.tv-panel')), modal: modalUp(), sel: checked(), poly: Boolean([...qa('button')].find((x) => (x.title || '').startsWith('Arrastrar vértices') && x.classList.contains('active'))) };`);
      if (!s.tv && !s.modal && !s.sel && !s.poly) break;
      await esc();
    }
    await ev(`const t = q('.tv-close'); if (t) t.click(); const b = btnT(/Limpiar selecci/); if (b) b.click(); await wait(300); return 0;`);
  };
  const openDd = async (name) => { await click(await at(`dd(${JSON.stringify(name)})`)); return ev(`return popCount();`); };
  const DDS = ['Supervisor', 'Zonas', 'Estados'];
  await reset();
  step('datos: 7 filas cargadas', (await ev(`return rows().length;`)) === 7, '');

  // (1) clic afuera: la capa se cierra con un clic real en cualquier parte de la interfaz.
  const targets = [
    ['una celda de fila del cajón', 'ANY(rows().map((r) => r.querySelector("td:nth-child(3)")))', 'at'],
    ['la mira (locate) de una fila', 'ANY(rows().map((r) => r.querySelector(".row-locate")))', 'at'],
    ['el encabezado de la tabla', 'ANY(qa(".table-wrap thead th"))', 'at'],
    ['el mapa', null, 'map'],
    ['la barra superior', null, 'bar'],
  ];
  for (const [label, expr, kind] of targets) {
    for (const name of DDS) {
      await reset();
      const n = await openDd(name);
      let p;
      if (kind === 'map') {
        p = await ev(`return MAPPT();`);
        if (!p.hit) throw new Error('sin punto libre del mapa');
      } else if (kind === 'bar') p = await atFree(`q('.topbar')`);
      else p = await at(expr);
      await click(p);
      const after = await ev(`return popCount();`);
      step(`(1) «${name}» abierto y clic real sobre ${label}: el popover se cierra`, n === 1 && after === 0, `abiertos antes=${n} después=${after}`);
    }
  }
  // (1) sobre la Vista tabla abierta
  for (const name of DDS) {
    await reset();
    await click(await at(`btnT(/^Vista tabla$/)`)); await wait(600);
    const tvOpen = await ev(`return Boolean(q('.tv-panel'));`);
    const n = await openDd(name);
    await click(await at(`q('.tv-panel .tv-title')`));
    const after = await ev(`return { pops: popCount(), tv: Boolean(q('.tv-panel')) };`);
    step(`(1) Vista tabla abierta, «${name}» abierto y clic real sobre la Vista tabla: el popover se cierra`, tvOpen && n === 1 && after.pops === 0, JSON.stringify({ tvOpen, n, ...after }));
  }
  // (1) otro desplegable: cambia de uno al otro (un solo popover) y el mismo botón alterna
  await reset();
  await openDd('Zonas');
  await click(await at(`dd('Estados')`));
  const sw = await ev(`return { pops: popCount(), estados: Boolean(q('.popover input[data-status-id]')) };`);
  step('(1) clic real en otro desplegable: queda UN solo popover y es el de Estados', sw.pops === 1 && sw.estados, JSON.stringify(sw));
  await click(await at(`dd('Estados')`));
  step('(1) clic real en el mismo desplegable: se cierra (alterna)', (await ev(`return popCount();`)) === 0, '');

  // (2) Esc con filas elegidas: cierra sólo el popover; la selección sigue; un segundo Esc (sin capa abierta) la limpia.
  await reset();
  await click(await at(`rows()[0].querySelector('input[type=checkbox]')`));
  await click(await at(`rows()[2].querySelector('input[type=checkbox]')`));
  const two = await ev(`return checked();`);
  step('(2) dos filas elegidas con clic real', two === 2, String(two));
  await openDd('Zonas');
  await esc();
  const e2 = await ev(`return { pops: popCount(), sel: checked() };`);
  step('(2) Esc con un popover abierto: se cierra el popover y las 2 filas siguen elegidas', e2.pops === 0 && e2.sel === 2, JSON.stringify(e2));
  await esc();
  step('(2) un segundo Esc, sin capas abiertas, limpia la selección (como hoy)', (await ev(`return checked();`)) === 0, '');

  // (3) orden de capas: Vista tabla > popover; ventana sobre la Vista tabla.
  await reset();
  await click(await at(`btnT(/^Vista tabla$/)`)); await wait(600);
  await openDd('Zonas');
  await esc();
  const e3a = await ev(`return { pops: popCount(), tv: Boolean(q('.tv-panel')) };`);
  step('(3) Vista tabla + popover: el primer Esc cierra SÓLO el popover', e3a.pops === 0 && e3a.tv, JSON.stringify(e3a));
  await esc();
  step('(3) el siguiente Esc cierra la Vista tabla', !(await ev(`return Boolean(q('.tv-panel'));`)), '');
  await reset();
  await click(await at(`btnT(/^Vista tabla$/)`)); await wait(600);
  await click(await at(`btnT(/^Archivo$/)`));
  await click(await at(`btnT(/^Info /)`)); await wait(500);
  const up = await ev(`return modalUp();`);
  await esc();
  const e3b = await ev(`return { modal: modalUp(), tv: Boolean(q('.tv-panel')) };`);
  step('(3) ventana abierta sobre la Vista tabla: Esc cierra la ventana y deja la Vista tabla', up && !e3b.modal && e3b.tv, JSON.stringify({ up, ...e3b }));
  await esc();
  step('(3) y el siguiente Esc cierra la Vista tabla', !(await ev(`return Boolean(q('.tv-panel'));`)), '');

  // (4) modo de dibujo/edición de polígonos con un popover abierto: Esc cierra sólo el popover.
  await reset();
  const polyBtn = `[...qa('button')].find((b) => (b.title || '').startsWith('Arrastrar vértices'))`;
  const polyOn = () => ev(`return ${polyBtn}.classList.contains('active');`);
  await click(await at(polyBtn));
  const on = await polyOn();
  await openDd('Zonas');
  await esc();
  const e4 = await ev(`return { pops: popCount() };`);
  step('(4) modo polígono + popover: Esc cierra el popover y el modo sigue activo', on && e4.pops === 0 && (await polyOn()), JSON.stringify({ on, ...e4 }));
  await esc();
  step('(4) el siguiente Esc termina el modo polígono', !(await polyOn()), '');

  // (5) Escribir en una caja de texto NO dispara atajos (H, V, L, Ctrl+Z, Alt+...): el guardia mira el
  // elemento real (composedPath), no el anfitrión del Shadow DOM, donde target/activeElement son el host.
  const typeKey = async (text, extra = {}) => {
    const code = 'Key' + text.toUpperCase();
    const k = { key: text, code, text, unmodifiedText: text, windowsVirtualKeyCode: text.toUpperCase().charCodeAt(0), nativeVirtualKeyCode: text.toUpperCase().charCodeAt(0), ...extra };
    await send('Input.dispatchKeyEvent', { type: 'keyDown', ...k });
    await send('Input.dispatchKeyEvent', { type: 'keyUp', ...k });
    await wait(250);
  };
  const before5 = await ev(`const i = sh.querySelector('.search-row input'); if (!i) return { error: 'sin caja' }; i.focus(); i.value = ''; return { legend: String(window.localStorage.getItem('centrality.legendMode')), tv: Boolean(sh.querySelector('.tv-panel')), focused: sh.activeElement === i };`);
  for (const ch of ['h', 'v', 'l']) await typeKey(ch);
  await typeKey('z', { modifiers: 2, text: undefined });
  await typeKey('1', { modifiers: 1 });
  const after5 = await ev(`const i = sh.querySelector('.search-row input'); return { legend: String(window.localStorage.getItem('centrality.legendMode')), tv: Boolean(sh.querySelector('.tv-panel')), value: i.value };`);
  step('(5) escribir h v l en la caja de búsqueda no dispara atajos (modo de leyenda y Vista tabla intactos)', !before5.error && before5.focused && after5.legend === before5.legend && after5.tv === false && after5.value.startsWith('hv'), JSON.stringify({ before5, after5 }));

  const failed = steps.filter((x) => !x.ok);
  console.log(JSON.stringify({ build: buildDir, steps: steps.length, failed }, null, 2));
  if (failed.length || !steps.length) exitCode = 1;
} catch (error) {
  console.log(JSON.stringify({ build: buildDir, ok: false, error: String(error.message ?? error) }, null, 2));
  exitCode = 1;
} finally {
  try { browser.close?.(); } catch {}
  cleanupStaleBrowsers(profileDir);
}
process.exit(exitCode);
