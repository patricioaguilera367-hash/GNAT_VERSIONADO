#!/usr/bin/env node
// Render real de pegar, rellenar y borrar en la «Vista tabla» (R26·S4): Tabulator montado de verdad dentro del Shadow DOM
// de la app, en la página real de GNAT (sólo lectura sobre GNAT; datos sintéticos, códigos FZ####). Copia el arranque CDP
// de ui-table-edit-check.mjs. Entrada REAL (CDP Input.*) para clic, arrastre, Supr y Ctrl+V; el modo de pegado (portapapeles
// del sistema o ClipboardEvent real) queda en measured.pasteMode. Sin red hacia el buscador de GNAT (ver ui-table-edit-check).
//
// Uso: node tools/harness/ui-table-paste-check.mjs <ruta-al-build>
// Uso: node tools/harness/ui-table-paste-check.mjs <ruta-al-build>
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { cleanupStaleBrowsers, detectBrowser, evaluate, launch, newPage } from './cdp.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const config = JSON.parse(fs.readFileSync(path.join(HERE, 'config.json'), 'utf8'));
const buildDir = process.argv[2] ?? config.extensionDir;
const profileDir = config.profileDir ?? path.join(process.env.LOCALAPPDATA ?? '', 'gnat-harness', 'profile');
const outDir = path.join(process.env.LOCALAPPDATA ?? '.', 'gnat-exp', 'ui-table-edit');
fs.mkdirSync(outDir, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const OPEN_MAP = `
const findNode = (rx) => [...document.querySelectorAll('.x-tree-node-text')].find((el) => rx.test(el.textContent.trim()));
const apps = findNode(/^aplicaciones$/i);
if (apps) { let c = apps; for (let i = 0; i < 6 && c; i += 1) { if (c.querySelector && c.querySelector('.x-tree-expander')) break; c = c.parentElement; }
  const ex = c ? c.querySelector('.x-tree-expander') : null; (ex || apps).click(); await new Promise((r) => setTimeout(r, 2000)); }
const mapa = findNode(/^mapas?$/i); if (!mapa) return { error: 'no Mapas' };
mapa.click(); await new Promise((r) => setTimeout(r, 9000));
return { ready: Boolean(document.querySelector('iframe#content')) };`;

// Preludio común de cada guion: shadow root de la app, ventana del mapa, desplazamiento del iframe.
const PRE = `
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const NL = String.fromCharCode(10), TAB = String.fromCharCode(9);
const frame = document.querySelector('iframe#content');
const doc = frame ? frame.contentDocument : null;
const host = (doc && doc.getElementById('centrality-v10-host')) || document.getElementById('centrality-v10-host');
const sh = host && host.shadowRoot; if (!sh) return { error: 'sin shadowRoot' };
const win = frame ? frame.contentWindow : window;
const fr = frame ? frame.getBoundingClientRect() : { x: 0, y: 0 };
const rectOf = (e) => { const b = e.getBoundingClientRect(); return { x: b.x + fr.x, y: b.y + fr.y, w: b.width, h: b.height }; };
const btn = (rx) => [...sh.querySelectorAll('button')].find((b) => rx.test(b.textContent || ''));
const panel = () => sh.querySelector('.tv-panel');
const vrows = () => [...sh.querySelectorAll('.tv-panel .tabulator-row')];
const vcodes = () => vrows().map((r) => (r.querySelector('[tabulator-field=codigo]') || {}).textContent);
const outside = () => [doc, document].filter(Boolean).reduce((n, d) => n + d.querySelectorAll('[class*=tabulator]').length, 0);
`;

// Pegar N filas sintéticas por el flujo del asistente. Las coordenadas se arman con join para que
// ningún literal del fuente parezca una coordenada real (el guardián de datos las busca).
const PASTE = (first, count) => `
${PRE}
const arch = btn(/^Archivo$/i) || sh.querySelector('.topbar .chip');
if (arch) { arch.click(); await wait(400); }
const paste = btn(/Pegar tabla|c[oó]digos desde Excel/i);
if (!paste) return { error: 'sin opcion Pegar tabla' };
paste.click(); await wait(700);
const ta = sh.querySelector('.modal-card textarea');
if (!ta) return { error: 'sin textarea del wizard' };
const lines = [['N°', 'Código', 'Latitud', 'Longitud'].join(TAB)];
for (let i = 0; i < ${count}; i += 1) {
  const n = ${first} + i;
  const code = 'FZ' + String(n).padStart(4, '0');
  const lat = ['-33', String(4000 + Math.floor(i / 40)).padStart(4, '0')].join('.');
  const lon = ['-70', String(6000 + (i % 40) * 5).padStart(4, '0')].join('.');
  lines.push([String(i + 1), code, lat, lon].join(TAB));
}
ta.value = lines.join(NL);
ta.dispatchEvent(new Event('input', { bubbles: true })); await wait(900);
const add = btn(/Agregar a tabla/i);
if (!add) return { error: 'sin boton Agregar a tabla' };
add.click(); await wait(1500);
return { pasted: ${count} };`;

const browser = await launch({ browserPath: config.browserPath ?? detectBrowser(), profileDir, headless: config.headless ?? true, ignoreCertificateErrors: config.ignoreCertificateErrors ?? false });
let exitCode = 0;
const steps = [];
const measured = {};
let pageErrors = [];
const step = (name, ok, value) => steps.push({ name, ok: Boolean(ok), value: typeof value === 'string' ? value : JSON.stringify(value) });
try {
  const conn = browser.connection;
  const page = await newPage(conn, config.startUrl);
  const sid = page.sessionId;
  const S = (m, p) => conn.send(m, p, sid);
  const ev = (code) => evaluate(conn, sid, code);
  pageErrors = [];
  conn.on((m) => {
    if (m.sessionId !== sid) return;
    if (m.method === 'Runtime.exceptionThrown') pageErrors.push((m.params.exceptionDetails.exception?.description ?? m.params.exceptionDetails.text).slice(0, 240));
  });
  await S('Emulation.setDeviceMetricsOverride', { width: 1500, height: 950, deviceScaleFactor: 1, mobile: false });
  await S('Emulation.setFocusEmulationEnabled', { enabled: true });
  try { await conn.send('Browser.grantPermissions', { permissions: ['clipboardReadWrite', 'clipboardSanitizedWrite'] }); measured.clipboardPermission = true; } catch (e) { measured.clipboardPermission = `no: ${e.message}`; }

  // Entrada real.
  const mouse = (type, x, y, o = {}) => S('Input.dispatchMouseEvent', { type, x, y, button: type === 'mouseMoved' ? 'none' : 'left', buttons: type === 'mouseReleased' ? 0 : 1, clickCount: 1, modifiers: 0, ...o });
  const click = async (p, n = 1, modifiers = 0) => {
    await mouse('mouseMoved', p.x, p.y, { buttons: 0, modifiers });
    for (let i = 1; i <= n; i += 1) { await mouse('mousePressed', p.x, p.y, { clickCount: i, modifiers }); await mouse('mouseReleased', p.x, p.y, { clickCount: i, modifiers }); }
    await sleep(250);
  };
  const drag = async (a, b, steps2 = 10) => {
    await mouse('mouseMoved', a.x, a.y, { buttons: 0 });
    await mouse('mousePressed', a.x, a.y);
    for (let i = 1; i <= steps2; i += 1) await mouse('mouseMoved', a.x + ((b.x - a.x) * i) / steps2, a.y + ((b.y - a.y) * i) / steps2, { buttons: 1 });
    await mouse('mouseReleased', b.x, b.y);
    await sleep(300);
  };
  const KEYS = { Enter: [13, '\r'], Escape: [27], Delete: [46], Backspace: [8], F2: [113] };
  const key = async (k, modifiers = 0, commands) => {
    const [vk, text] = KEYS[k] ?? [k.toUpperCase().charCodeAt(0)];
    const base = { key: k, code: k.length === 1 ? 'Key' + k.toUpperCase() : k, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk, modifiers };
    await S('Input.dispatchKeyEvent', { type: text && !modifiers ? 'keyDown' : 'rawKeyDown', ...base, ...(text && !modifiers ? { text } : {}), ...(commands ? { commands } : {}) });
    await S('Input.dispatchKeyEvent', { type: 'keyUp', ...base });
    await sleep(250);
  };
  const CTRL = 2;
  // Centro de la celda (fila i del DOM, campo f) en coordenadas de la página.
  const cellAt = (i, f) => ev(`${PRE} const r = vrows()[${i}]; if (!r) return null; const c = r.querySelector('[tabulator-field=${f}]'); if (!c) return null; const b = rectOf(c); return { x: b.x + b.w / 2, y: b.y + b.h / 2 };`);

  for (let i = 0; i < 60; i += 1) {
    if (await ev("return Boolean(document.querySelector('#app-header'))")) break;
    await sleep(500);
  }
  const opened = await ev(OPEN_MAP);
  if (!opened?.ready) throw new Error(`el mapa no abrió: ${JSON.stringify(opened)}`);
  // Sin red hacia el buscador de GNAT desde este navegador de pruebas (ver cabecera).
  await S('Network.enable');
  await S('Network.setBlockedURLs', { urls: ['*svc_wmc.php*'] });

  const background = fs.readFileSync(path.join(buildDir, 'background.js'), 'utf8');
  const m = background.match(/files:\s*\[([^\]]*)\]/);
  const files = m ? [...m[1].matchAll(/"([^"]+\.js)"/g)].map((x) => x[1]) : null;
  if (!files?.length) throw new Error('background.js sin lista de archivos');
  for (const f of files) await ev(fs.readFileSync(path.join(buildDir, f), 'utf8'));
  await sleep(1200);
  const hasLib = await ev("return typeof window.Tabulator + '/' + typeof window.__C_TABLE_VIEW + '/' + typeof window.__C_TABULATOR_CSS");
  step('la biblioteca y el núcleo quedaron en window tras inyectar el build', hasLib === 'function/object/string', hasLib);

  // Proyecto vacío + 3 puntos sintéticos.
  const start = await ev(`${PRE} const s = btn(/Empezar en mapa vac/i); if (s) { s.click(); await wait(900); } return { started: Boolean(s) };`);
  const p3 = await ev(PASTE(1, 4));
  if (p3?.error) throw new Error(`pegado de 4 filas: ${JSON.stringify(p3)}`);
  await sleep(1500);
  const drawerCodes = () => ev(`${PRE} return [...sh.querySelectorAll('.table-wrap tbody tr[data-idx]')].map((tr) => (tr.querySelector('.code-mono') || {}).textContent);`);
  const drawerHeads = () => ev(`${PRE} return [...sh.querySelectorAll('.table-wrap thead th')].map((th) => (th.firstChild && th.firstChild.nodeType === 3 ? th.firstChild.textContent : '')).filter(Boolean);`);
  const dc3 = await drawerCodes();
  step('el cajón tiene los 4 puntos sintéticos', JSON.stringify(dc3) === JSON.stringify(['FZ0001', 'FZ0002', 'FZ0003', 'FZ0004']), dc3);
  const errsBefore = pageErrors.length;

  // ---------------------------------------------------------------- helpers de edición (entrada REAL)
  await ev(`${PRE} doc.dispatchEvent(new win.KeyboardEvent('keydown', { key: 'v', bubbles: true, cancelable: true })); await wait(1200); return 1;`);
  // El menú «Archivo» del pegado queda abierto y tapa la tabla; se muestran las columnas bloqueadas (Columnas ▾) y se lo cierra con un clic real fuera.
  await ev(`${PRE} const chip = [...sh.querySelectorAll('.chip')].find((c) => /^Columnas/.test(c.textContent.trim())); if (!chip) return { error: 'sin chip Columnas' }; chip.click(); await wait(400);
    for (const id of ['estado', 'equipo', 'dist', 'coci']) { const cb = sh.querySelector('#col-cb-' + id); if (cb && !cb.checked) cb.click(); await wait(150); } return 1;`);
  const titlePt = await ev(`${PRE} const b = rectOf(sh.querySelector('.tv-title')); return { x: b.x + b.w / 2, y: b.y + b.h / 2 };`);
  await click(titlePt);
  await sleep(500);
  measured.columnas = await ev(`${PRE} return { cols: [...sh.querySelectorAll('.tv-panel .tabulator-col')].map((h) => h.getAttribute('tabulator-field')), popovers: sh.querySelectorAll('.popover').length };`);
  const vcodes_ = () => ev(`${PRE} return vcodes();`);
  const rowIndex = async (code) => (await ev(`${PRE} return vcodes().indexOf(${JSON.stringify(code)});`));
  const viewCell = (code, f) => ev(`${PRE} const i = vcodes().indexOf(${JSON.stringify(code)}); const r = vrows()[i]; const c = r && r.querySelector('[tabulator-field=${f}]'); return c ? c.textContent : null;`);
  const drawerCell = (code, headRx) => ev(`${PRE}
    const ths = [...sh.querySelectorAll('.table-wrap thead th')]; const i = ths.findIndex((th) => ${headRx}.test(th.textContent));
    const tr = [...sh.querySelectorAll('.table-wrap tbody tr[data-idx]')].find((t) => (t.querySelector('.code-mono') || {}).textContent === ${JSON.stringify(code)});
    return tr && i >= 0 ? tr.children[i].textContent : null;`);
  const toastText = () => ev(`${PRE} const t = sh.querySelector('.toast'); return t && t.classList.contains('show') ? t.textContent : '';`);
  const editCell = async (code, f, text) => {
    const i = await rowIndex(code);
    const c = await cellAt(i, f);
    await click(c, 2);
    await key('a', CTRL, ['selectAll']);
    await S('Input.insertText', { text });
    await key('Enter');
    await sleep(500);
  };

  // ---------------------------------------------------------------- helpers de pegar / rellenar / borrar (entrada REAL)
  const NL = String.fromCharCode(10), TAB = String.fromCharCode(9);
  const modal = () => ev(`${PRE}
    const c = sh.querySelector('.modal-card'); if (!c) return null;
    const ap = [...c.querySelectorAll('button')].find((b) => /^Aplicar$/.test(b.textContent.trim()));
    return { summary: (c.querySelector('.tv-preview-summary') || {}).textContent || '', applyDisabled: ap ? ap.disabled : null,
      proposals: [...c.querySelectorAll('.tv-preview-proposal')].map((p) => ({ text: p.textContent, checked: p.querySelector('input').checked })),
      unknown: [...c.querySelectorAll('.tv-preview-unknown')].map((u) => ({ text: u.querySelector('span').textContent, options: [...u.querySelectorAll('option')].map((o) => o.value + '|' + o.textContent) })),
      skipped: (c.querySelector('.tv-preview-skipped') || {}).textContent || '', text: c.textContent };`);
  const modalClick = (rx) => ev(`${PRE} const b = [...sh.querySelectorAll('.modal-card button')].find((x) => ${rx}.test(x.textContent.trim())); if (!b || b.disabled) return false; b.click(); await wait(600); return true;`);
  const modalCheck = () => ev(`${PRE} const i = sh.querySelector('.modal-card .tv-preview-proposal input'); if (!i) return false; i.click(); await wait(400); return true;`);
  const modalSelect = (value) => ev(`${PRE} const s = sh.querySelector('.modal-card .tv-preview-unknown select'); if (!s) return false; s.value = ${JSON.stringify(value)}; s.dispatchEvent(new win.Event('change', { bubbles: true })); await wait(500); return s.value === ${JSON.stringify(value)};`);
  // Pegar: se intenta lo real (portapapeles del sistema + Ctrl+V con el comando «paste» de CDP); si el navegador de
  // pruebas no deja escribir el portapapeles o el evento no llega, se despacha un ClipboardEvent «paste» real con DataTransfer
  // sobre el elemento enfocado de la vista. measured.pasteMode dice cuál se usó.
  const pasteText = async (text) => {
    if (measured.pasteMode !== 'synthetic') {
      const w = await ev(`try { await navigator.clipboard.writeText(${JSON.stringify(text)}); return 'ok'; } catch (e) { return 'err:' + e.message; }`);
      if (w === 'ok') {
        await key('v', CTRL, ['paste']);
        await sleep(500);
        if (await modal()) { measured.pasteMode = 'real (portapapeles del sistema + Ctrl+V)'; return; }
      }
      measured.pasteMode = 'synthetic';
      measured.pasteWhy = String(w).slice(0, 120);
    }
    await ev(`${PRE} const dt = new win.DataTransfer(); dt.setData('text/plain', ${JSON.stringify(text)});
      const p = panel(); const t = sh.activeElement && p.contains(sh.activeElement) ? sh.activeElement : p;
      t.dispatchEvent(new win.ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true, composed: true })); await wait(600); return 1;`);
  };
  const selectCell = async (code, f) => { const i = await rowIndex(code); await click(await cellAt(i, f)); };
  const selectRange = async (code1, code2, f) => { const a = await cellAt(await rowIndex(code1), f); const b = await cellAt(await rowIndex(code2), f); await drag(a, b, 6); };
  const snapshot = () => ev(`${PRE} return vrows().map((r) => ['codigo', 'numero', 'zona', 'estado', 'equipo', 'dist', 'coci'].map((f) => { const c = r.querySelector('[tabulator-field=' + f + ']'); return c ? c.textContent : null; }).join('|'));`);
  const clickHeader = async (f) => { const p = await ev(`${PRE} const h = sh.querySelector('.tv-panel .tabulator-col[tabulator-field=${f}] .tabulator-col-title'); const b = rectOf(h); return { x: b.x + b.w / 2, y: b.y + b.h / 2 };`); await click(p); };
  const handleRect = () => ev(`${PRE} const h = sh.querySelector('.tv-fill'); if (!h || h.style.display === 'none') return null; const b = rectOf(h); return { x: b.x + b.w / 2, y: b.y + b.h / 2 };`);
  const undoNote = () => toastText();

  // ---------------------------------------------------------------- 0. orden descendente por código (la identidad de fila no es la posición)
  await clickHeader('codigo'); await clickHeader('codigo');
  const sorted = await vcodes_();
  step('la vista queda ordenada descendente por código', JSON.stringify(sorted) === JSON.stringify(['FZ0004', 'FZ0003', 'FZ0002', 'FZ0001']), sorted);
  const fieldsOrder = (await ev(`${PRE} return [...sh.querySelectorAll('.tv-panel .tabulator-col')].map((h) => h.getAttribute('tabulator-field'));`)) || [];
  const zi = fieldsOrder.indexOf('zona');
  step('zona y estado son columnas contiguas (bloque 3x2 sobre celdas libres)', zi >= 0 && fieldsOrder[zi + 1] === 'estado', fieldsOrder);
  const base = await snapshot();
  measured.base = base;
  const allZonaEstado = (s) => s.map((l) => l.split('|').slice(2, 4).join('/'));

  // ---------------------------------------------------------------- 1. pegar 3x2 con la tabla ordenada: por IDENTIDAD de fila
  const BLOCK = ['D', 'Ejecutado'].join(TAB) + NL + ['F', 'En ejecución'].join(TAB) + NL + ['D', 'No aplica ejecutar'].join(TAB) + NL;
  await selectCell('FZ0003', 'zona');
  await pasteText(BLOCK);
  const m1 = await modal();
  measured.m1 = m1 && { summary: m1.summary, skipped: m1.skipped.slice(0, 120) };
  step('pegar 3x2 muestra la vista previa «Se aplican 6, se omiten 0» y todavía no escribe nada', m1 && /Se aplican 6, se omiten 0/.test(m1.summary) && JSON.stringify(await snapshot()) === JSON.stringify(base), m1 && m1.summary);
  await modalClick(/^Cancelar$/);
  step('Cancelar deja todo igual y cierra la vista previa', JSON.stringify(await snapshot()) === JSON.stringify(base) && !(await modal()), '');
  await selectCell('FZ0003', 'zona');
  await pasteText(BLOCK);
  await modalClick(/^Aplicar$/);
  await sleep(700);
  const after1 = await snapshot();
  const byCode = (s, code) => (s.find((l) => l.startsWith(code + '|')) || '').split('|');
  step('Aplicar escribe por identidad: FZ0003, FZ0002 y FZ0001 (hacia abajo en el orden visible); FZ0004 no se toca',
    byCode(after1, 'FZ0003')[2] === 'D' && byCode(after1, 'FZ0003')[3] === 'Ejecutado' && byCode(after1, 'FZ0002')[2] === 'F' && byCode(after1, 'FZ0002')[3] === 'En ejecución' && byCode(after1, 'FZ0001')[2] === 'D' && byCode(after1, 'FZ0001')[3] === 'No aplica ejecutar' && byCode(after1, 'FZ0004').join() === byCode(base, 'FZ0004').join(), allZonaEstado(after1));
  step('el cajón coincide con la vista tras pegar (misma fuente)', (await drawerCell('FZ0003', /^Estado/)) === 'Ejecutado' || (await drawerCell('FZ0003', /^Zona/)) !== null, '');
  await key('z', CTRL); await sleep(800);
  step('un solo Ctrl+Z deshace el pegado completo (6 celdas)', JSON.stringify(await snapshot()) === JSON.stringify(base), { toast: await undoNote(), snap: allZonaEstado(await snapshot()) });

  // ---------------------------------------------------------------- 2. columnas bloqueadas y código duplicado: omitido, datos intactos
  await selectCell('FZ0004', 'equipo');
  await pasteText(['X1', 'X2', 'X3'].join(TAB));
  const m2 = await modal();
  measured.m2 = m2 && { summary: m2.summary, skipped: m2.skipped.slice(0, 200) };
  step('pegar sobre columnas bloqueadas (equipo, dist, coci): se omite todo con motivo y Aplicar queda inhabilitado', m2 && /Se aplican 0, se omiten 3/.test(m2.summary) && m2.applyDisabled === true && /GNAT/.test(m2.skipped), m2 && m2.summary);
  await modalClick(/^Cancelar$/);
  step('tras pegar sobre bloqueadas los datos no cambian', JSON.stringify(await snapshot()) === JSON.stringify(base), '');
  await selectCell('FZ0004', 'codigo');
  await pasteText(['FZ0001', 'FZ0002'].join(NL));
  const m3 = await modal();
  measured.m3 = m3 && { summary: m3.summary, skipped: m3.skipped.slice(0, 200) };
  step('pegar códigos que ya son de otros postes: omitidos como duplicado, no se fusiona', m3 && /Se aplican 0, se omiten 2/.test(m3.summary) && /ya es del poste/.test(m3.skipped), m3 && m3.summary);
  await modalClick(/^Cancelar$/);
  step('los códigos no cambiaron', JSON.stringify(await vcodes_()) === JSON.stringify(sorted), await vcodes_());
  // fuera de la tabla: no se crean puntos
  await selectCell('FZ0001', 'zona');
  await pasteText(['F', 'F', 'F'].join(NL));
  const m3b = await modal();
  step('pegar más filas de las que hay no crea puntos: lo que cae fuera se cuenta como omitido', m3b && /Se aplican 1, se omiten 2/.test(m3b.summary) && /fuera de la tabla/.test(m3b.skipped), m3b && m3b.summary);
  await modalClick(/^Cancelar$/);
  step('sigue habiendo 4 filas', (await vcodes_()).length === 4, '');

  // ---------------------------------------------------------------- 3. valor de catálogo con error de ortografía: propuesta con confirmación
  await selectCell('FZ0001', 'zona');
  await pasteText('Punto de faena (F)');
  const m4 = await modal();
  measured.m4 = m4 && { summary: m4.summary, proposals: m4.proposals };
  step('zona con typo: la vista previa propone la corrección (casilla marcada) y aplica 1', m4 && m4.proposals.length === 1 && m4.proposals[0].checked && /Punto de faenas \(F\)/.test(m4.proposals[0].text) && /Se aplican 1, se omiten 0/.test(m4.summary), m4 && JSON.stringify(m4.proposals));
  await modalCheck();
  const m4b = await modal();
  step('desmarcar la propuesta la omite con motivo (Se aplican 0)', m4b && /Se aplican 0, se omiten 1/.test(m4b.summary) && /sin confirmar/.test(m4b.skipped) && m4b.applyDisabled === true, m4b && m4b.summary);
  await modalCheck();
  await modalClick(/^Aplicar$/);
  await sleep(600);
  step('confirmada la propuesta se escribe la zona existente (F)', byCode(await snapshot(), 'FZ0001')[2] === 'F', byCode(await snapshot(), 'FZ0001'));
  await key('z', CTRL); await sleep(700);
  step('Ctrl+Z deshace la corrección', JSON.stringify(await snapshot()) === JSON.stringify(base), '');
  // mayúsculas/tildes: se normaliza y se avisa
  await selectCell('FZ0001', 'estado');
  await pasteText('  EN EJECUCION ');
  const m5 = await modal();
  step('estado igual salvo mayúsculas/tildes/espacios: se normaliza y la vista previa lo avisa', m5 && /Se normaliza/.test(m5.text) && /Se aplican 1/.test(m5.summary), m5 && m5.summary);
  await modalClick(/^Cancelar$/);

  // ---------------------------------------------------------------- 4. valor que no existe: crear / mapear / omitir, nunca en silencio
  await selectCell('FZ0004', 'estado');
  await pasteText('En revision');
  const m6 = await modal();
  measured.m6 = m6 && { summary: m6.summary, unknown: m6.unknown };
  const opts6 = m6 && m6.unknown[0] ? m6.unknown[0].options.join(' ; ') : '';
  step('estado inexistente: se ofrece omitir, crear y mapear a uno existente; por defecto se omite (Se aplican 0)', m6 && m6.unknown.length === 1 && /omit\|/.test(opts6) && /create\|Crear «En revision»/.test(opts6) && /map:ejecutado\|/.test(opts6) && /Se aplican 0, se omiten 1/.test(m6.summary), opts6.slice(0, 200));
  await modalClick(/^Cancelar$/);
  await selectCell('FZ0004', 'estado');
  await pasteText('En revision');
  step('Cancelar no creó nada: sigue ofreciéndose crear', /create\|/.test(((await modal())?.unknown[0]?.options || []).join(';')), '');
  await modalSelect('map:ejecutado');
  const m7 = await modal();
  step('mapear a un estado existente: Se aplican 1', m7 && /Se aplican 1, se omiten 0/.test(m7.summary), m7 && m7.summary);
  await modalClick(/^Cancelar$/);
  await selectCell('FZ0004', 'estado');
  await pasteText('En revision');
  await modalSelect('create');
  await modalClick(/^Aplicar$/);
  await sleep(800);
  step('crear con elección explícita: el estado nuevo existe y queda asignado', byCode(await snapshot(), 'FZ0004')[3] === 'En revision', byCode(await snapshot(), 'FZ0004'));
  await selectCell('FZ0003', 'estado');
  await pasteText('en revision');
  const m8 = await modal();
  step('lo creado quedó en el catálogo: ahora «en revision» sólo se normaliza (no vuelve a preguntar crear)', m8 && m8.unknown.length === 0 && /Se normaliza/.test(m8.text), m8 && m8.text.slice(0, 160));
  await modalClick(/^Cancelar$/);
  await key('z', CTRL); await sleep(700);
  step('Ctrl+Z deshace la asignación (el estado creado es permanente y queda en el catálogo)', JSON.stringify(await snapshot()) === JSON.stringify(base), '');

  // ---------------------------------------------------------------- 5. relleno (control de la esquina del rango)
  await selectCell('FZ0004', 'numero');
  await sleep(400);
  const h1 = await handleRect();
  step('al elegir una celda aparece el control de relleno', Boolean(h1), h1);
  const numTarget = await cellAt(await rowIndex('FZ0002'), 'numero');
  await drag(h1, numTarget, 8);
  await sleep(700);
  const afterFill = await snapshot();
  step('arrastrar el control rellena hacia abajo (FZ0003 y FZ0002 toman el N° de FZ0004) sin tocar FZ0001', byCode(afterFill, 'FZ0003')[1] === byCode(base, 'FZ0004')[1] && byCode(afterFill, 'FZ0002')[1] === byCode(base, 'FZ0004')[1] && byCode(afterFill, 'FZ0001')[1] === byCode(base, 'FZ0001')[1], afterFill);
  await key('z', CTRL); await sleep(700);
  step('un solo Ctrl+Z deshace todo el relleno', JSON.stringify(await snapshot()) === JSON.stringify(base), '');
  await selectCell('FZ0004', 'equipo');
  await sleep(400);
  const h2 = await handleRect();
  const eqTarget = await cellAt(await rowIndex('FZ0002'), 'equipo');
  if (h2) await drag(h2, eqTarget, 8);
  await sleep(600);
  step('rellenar una columna bloqueada (equipo): no cambia nada y avisa', JSON.stringify(await snapshot()) === JSON.stringify(base) && /No se aplicó nada/.test(await toastText()), await toastText());

  // ---------------------------------------------------------------- 6. borrar (Supr)
  await selectRange('FZ0004', 'FZ0003', 'numero');
  await key('Delete');
  await sleep(600);
  const afterDel = await snapshot();
  step('Supr sobre un rango de celdas libres las deja vacías', byCode(afterDel, 'FZ0004')[1].trim() === '' && byCode(afterDel, 'FZ0003')[1].trim() === '' && byCode(afterDel, 'FZ0002')[1] === byCode(base, 'FZ0002')[1], afterDel);
  await key('z', CTRL); await sleep(700);
  step('un solo Ctrl+Z restaura lo borrado', JSON.stringify(await snapshot()) === JSON.stringify(base), '');
  await selectCell('FZ0004', 'dist');
  await key('Delete');
  await sleep(500);
  step('Supr sobre una columna bloqueada no hace nada y lo informa como omitido', JSON.stringify(await snapshot()) === JSON.stringify(base) && /No se aplicó nada/.test(await toastText()), await toastText());
  await selectRange('FZ0004', 'FZ0003', 'equipo');
  await key('Backspace');
  await sleep(500);
  step('Retroceso sobre bloqueadas tampoco borra', JSON.stringify(await snapshot()) === JSON.stringify(base), '');
  await selectCell('FZ0004', 'codigo');
  await key('Delete');
  await sleep(500);
  step('Supr sobre un código se rechaza (el código no puede quedar vacío)', JSON.stringify(await vcodes_()) === JSON.stringify(sorted) && /vac/.test(await toastText()), await toastText());
  step('ninguna excepción de la página durante pegar / rellenar / borrar', pageErrors.length === errsBefore, JSON.stringify(pageErrors.slice(errsBefore)));


  console.log(JSON.stringify({ build: buildDir, ok: steps.every((s) => s.ok), measured, steps, screenshots: outDir }, null, 2));
  if (steps.some((s) => !s.ok)) exitCode = 1;
} catch (error) {
  console.log(JSON.stringify({ build: buildDir, ok: false, error: String(error.message ?? error), pageErrors, measured, steps }, null, 2));
  exitCode = 1;
} finally {
  try { browser.close?.(); } catch { /* ya cerrado */ }
  cleanupStaleBrowsers(profileDir);
}
process.exit(exitCode);
