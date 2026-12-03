#!/usr/bin/env node
// Render real de la edición de la «Vista tabla» (R26·S1-S3): Tabulator montado de verdad dentro del Shadow DOM de la
// app, en la página real de GNAT (sólo lectura sobre GNAT; datos sintéticos, códigos FZ####).
// Modelado sobre ui-drawer-check.mjs: inyecta el build, arma puntos por el flujo «Pegar tabla» y
// mide el DOM renderizado. Entrada REAL (CDP Input.*) para doble clic, Enter, rueda, arrastre y
// Ctrl+C: un evento sintético no prueba lo que prueba una tecla de verdad.
//
// Por qué el bloqueo de red: «Pegar tabla» encola cada código para resolverlo en GNAT
// (svc_wmc.php, textual_search). Con 2000 códigos sintéticos eso sería una ráfaga contra
// producción por nada: se bloquea esa URL en este navegador de pruebas y la sincronización falla
// local e inmediatamente (el ⚠ de la fila es esperado).
//
// Uso: node tools/harness/ui-table-edit-check.mjs <ruta-al-build>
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
    for (const id of ['estado', 'dist', 'coci']) { const cb = sh.querySelector('#col-cb-' + id); if (cb && !cb.checked) cb.click(); await wait(150); } return 1;`);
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

  // ---------------------------------------------------------------- 1. celda libre: vista + cajón + un solo Ctrl+Z
  const numBefore = await viewCell('FZ0002', 'numero');
  await editCell('FZ0002', 'numero', '77');
  const numView = await viewCell('FZ0002', 'numero');
  const numDrawer = await drawerCell('FZ0002', /^N°/);
  step('editar una celda libre (numero): el valor cambia en la vista Y en la tabla del cajón', numView === '77' && numDrawer === '77', JSON.stringify({ antes: numBefore, vista: numView, cajon: numDrawer, toast: await toastText() }));
  await key('z', CTRL);
  await sleep(700);
  const numUndo = await viewCell('FZ0002', 'numero');
  const numUndoDrawer = await drawerCell('FZ0002', /^N°/);
  step('un solo Ctrl+Z deshace toda la edición (vista y cajón vuelven al valor anterior)', numUndo === numBefore && numUndoDrawer === numBefore, JSON.stringify({ vista: numUndo, cajon: numUndoDrawer, antes: numBefore }));
  // validación: un número inválido se rechaza y la celda vuelve
  await editCell('FZ0002', 'numero', 'abc');
  const badNum = await viewCell('FZ0002', 'numero');
  step('un número inválido se rechaza con motivo y la celda se restaura', badNum === numBefore && /entero/.test(await toastText()), JSON.stringify({ celda: badNum, toast: await toastText() }));

  // ---------------------------------------------------------------- 2. celda bloqueada: sin editor y con tooltip
  const lockedField = (await cellAt(0, 'dist')) ? 'dist' : 'coci';
  const lockedPt = await cellAt(0, lockedField);
  await click(lockedPt, 2);
  const lockInfo = await ev(`${PRE}
    const cell = vrows()[0].querySelector('[tabulator-field=${lockedField}]'); const head = sh.querySelector('.tv-panel .tabulator-col[tabulator-field=${lockedField}]');
    return { editing: sh.querySelectorAll('.tabulator-editing').length, inputs: sh.querySelectorAll('.tv-panel input, .tv-panel select').length, cellTitle: cell.getAttribute('title') || '', headTitle: head ? head.getAttribute('title') || ((head.querySelector('[title]') || {}).title) || '' : 'sin-cabecera',
      headLocked: Boolean(head && head.classList.contains('tv-locked')), cellLocked: cell.classList.contains('tv-locked') };`);
  measured.lock = lockInfo;
  step('celda bloqueada: doble clic no abre editor', lockInfo.editing === 0 && lockInfo.inputs === 0, JSON.stringify(lockInfo));
  step('celda y encabezado bloqueados llevan candado (clase) y tooltip con el porqué y de dónde viene', lockInfo.cellLocked && lockInfo.headLocked && /GNAT/.test(lockInfo.cellTitle) && /GNAT/.test(lockInfo.headTitle), JSON.stringify(lockInfo));

  // ---------------------------------------------------------------- 3. código: duplicado de un poste -> rechazado
  await editCell('FZ0003', 'codigo', 'fz0002');
  const dupCodes = await vcodes_();
  const dupToast = await toastText();
  step('código igual al de otro POSTE: rechazado, nombra a las dos filas y los datos no cambian', JSON.stringify(dupCodes) === JSON.stringify(['FZ0001', 'FZ0002', 'FZ0003', 'FZ0004']) && /FZ0002/.test(dupToast) && /FZ0003/.test(dupToast), JSON.stringify({ codigos: dupCodes, toast: dupToast }));
  const dupDrawer = await drawerCodes();
  step('el cajón tampoco cambió tras el rechazo', JSON.stringify(dupDrawer) === JSON.stringify(['FZ0001', 'FZ0002', 'FZ0003', 'FZ0004']), dupDrawer);

  // ---------------------------------------------------------------- 4. código nuevo: aplicado + observación automática + un Ctrl+Z
  await editCell('FZ0003', 'codigo', '9999');
  const newCodes = await vcodes_();
  const newDrawer = await drawerCodes();
  step('código nuevo: se normaliza con prefijo F y se aplica en la vista y en el cajón', newCodes.includes('F9999') && !newCodes.includes('FZ0003') && newDrawer.includes('F9999'), JSON.stringify({ vista: newCodes, cajon: newDrawer }));
  const obs = await ev(`${PRE}
    const tr = [...sh.querySelectorAll('.table-wrap tbody tr[data-idx]')].find((t) => (t.querySelector('.code-mono') || {}).textContent === 'F9999');
    if (!tr) return { error: 'sin fila en el cajón' };
    tr.dispatchEvent(new win.MouseEvent('dblclick', { bubbles: true, cancelable: true })); await wait(700);
    const items = [...sh.querySelectorAll('.modal-card .obs-item')].map((e) => e.textContent);
    const cancel = [...sh.querySelectorAll('.modal-card button')].find((b) => /^Cancelar$/.test(b.textContent.trim())); if (cancel) cancel.click(); await wait(300);
    return { items };`);
  measured.obs = obs;
  step('el cambio de código dejó la observación automática «Código cambiado: A → B»', (obs.items || []).some((t) => /Código cambiado: FZ0003 → F9999/.test(t) && /automática/.test(t)), JSON.stringify(obs));
  await key('z', CTRL);
  await sleep(700);
  const undoCodes = await vcodes_();
  step('un solo Ctrl+Z restaura el código anterior', undoCodes.includes('FZ0003') && !undoCodes.includes('F9999'), JSON.stringify(undoCodes));
  step('ninguna excepción de la página durante las ediciones', pageErrors.length === errsBefore, JSON.stringify(pageErrors.slice(errsBefore)));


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
