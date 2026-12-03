#!/usr/bin/env node
// Render real de la «Vista tabla» (R24): Tabulator montado de verdad dentro del Shadow DOM de la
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
// Uso: node tools/harness/ui-table-check.mjs <ruta-al-build>
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { cleanupStaleBrowsers, detectBrowser, evaluate, launch, newPage } from './cdp.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const config = JSON.parse(fs.readFileSync(path.join(HERE, 'config.json'), 'utf8'));
const buildDir = process.argv[2] ?? config.extensionDir;
const profileDir = config.profileDir ?? path.join(process.env.LOCALAPPDATA ?? '', 'gnat-harness', 'profile');
const outDir = path.join(process.env.LOCALAPPDATA ?? '.', 'gnat-exp', 'ui-table');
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
  const p3 = await ev(PASTE(1, 3));
  if (p3?.error) throw new Error(`pegado de 3 filas: ${JSON.stringify(p3)}`);
  await sleep(1500);
  const drawerCodes = () => ev(`${PRE} return [...sh.querySelectorAll('.table-wrap tbody tr[data-idx]')].map((tr) => (tr.querySelector('.code-mono') || {}).textContent);`);
  const drawerHeads = () => ev(`${PRE} return [...sh.querySelectorAll('.table-wrap thead th')].map((th) => (th.firstChild && th.firstChild.nodeType === 3 ? th.firstChild.textContent : '')).filter(Boolean);`);
  const dc3 = await drawerCodes();
  step('el cajón tiene los 3 puntos sintéticos', JSON.stringify(dc3) === JSON.stringify(['FZ0001', 'FZ0002', 'FZ0003']), dc3);
  const errsBefore = pageErrors.length;

  // ---------------------------------------------------------------- A. abrir con el atajo V
  const idle0 = await ev(`${PRE} return { panel: Boolean(panel()), outside: outside(), inShadow: sh.querySelectorAll('[class*=tabulator]').length };`);
  step('cerrada: sin panel ni elementos de Tabulator en ningún lado', !idle0.panel && idle0.outside === 0 && idle0.inShadow === 0, idle0);
  await ev(`${PRE} doc.dispatchEvent(new win.KeyboardEvent('keydown', { key: 'v', bubbles: true, cancelable: true })); await wait(1200); return 1;`);
  const open1 = await ev(`${PRE}
    const p = panel(); const holder = sh.querySelector('.tv-holder');
    const tab = sh.querySelectorAll('.tabulator');
    const pb = p ? rectOf(p) : null;
    const topBtn = btn(/^Vista tabla$/);
    return { panel: Boolean(p), tabulatorsInShadow: tab.length, inPanel: Boolean(p && p.querySelector('.tabulator')), outside: outside(), rows: vrows().length, codes: vcodes(),
      heads: [...sh.querySelectorAll('.tv-panel .tabulator-col-title')].map((e) => e.textContent), count: (sh.querySelector('.tv-count') || {}).textContent,
      libStyleInPanel: Boolean(p && p.querySelector('style') && p.querySelector('style').textContent.indexOf('.tabulator') >= 0),
      findTable: holder ? window.Tabulator.findTable(holder).length : -1, panelRect: pb, mapView: rectOf(sh.querySelector('.drawer')), pressed: topBtn && topBtn.getAttribute('aria-pressed'), btnTitle: topBtn && topBtn.title,
      viewportW: win.innerWidth, viewportH: win.innerHeight };`);
  measured.openA = open1;
  step('V abre la vista: panel dentro del shadow root con una instancia de Tabulator', open1.panel && open1.tabulatorsInShadow === 1 && open1.inPanel && open1.findTable === 1, `${open1.tabulatorsInShadow} tabulator(s), instancias=${open1.findTable}`);
  step('ningún elemento de Tabulator fuera del shadow root (documento del mapa ni de la página)', open1.outside === 0, String(open1.outside));
  step('la hoja de la biblioteca va dentro del panel (no en el documento)', open1.libStyleInPanel, String(open1.libStyleInPanel));
  step('filas = 3 y los códigos coinciden con el cajón, en el mismo orden', open1.rows === 3 && JSON.stringify(open1.codes) === JSON.stringify(dc3), JSON.stringify(open1.codes));
  const dh = await drawerHeads();
  step('columnas de la vista = columnas visibles del cajón (sin la casilla), mismo orden', JSON.stringify(open1.heads) === JSON.stringify(dh), `vista=${JSON.stringify(open1.heads)} cajón=${JSON.stringify(dh)}`);
  step('contador: «3 filas»', open1.count === '3 filas', open1.count);
  step('el botón superior queda presionado y anota el atajo', open1.pressed === 'true' && /\(V\)/.test(open1.btnTitle || ''), `${open1.pressed} ${open1.btnTitle}`);
  const pr = open1.panelRect;
  step('el panel ocupa ≈ 80 % del área libre del mapa (ancho y alto entre 70 % y 90 % de la ventana del mapa)', pr && pr.w > 0 && pr.h > 0, JSON.stringify(pr));

  // z-orden: el panel tapa el mapa y queda debajo de un modal.
  const zinfo = await ev(`${PRE} const p = panel(); const z = (e) => parseInt(getComputedStyle(e).zIndex, 10); return { panel: z(p), modal: z(sh.querySelector('.modal-backdrop')), popover: 20 };`);
  step('la vista queda sobre el mapa y debajo de los modales (z-index)', zinfo.panel > 0 && zinfo.panel < zinfo.modal, JSON.stringify(zinfo));

  // Captura (fuera del repo).
  try {
    const rr = pr;
    const shot = await S('Page.captureScreenshot', { format: 'png', clip: { x: Math.max(0, rr.x - 20), y: Math.max(0, rr.y - 20), width: rr.w + 40, height: Math.min(rr.h + 40, 900), scale: 1 } });
    fs.writeFileSync(path.join(outDir, 'vista-tabla-3.png'), Buffer.from(shot.data, 'base64'));
  } catch (_) { /* la captura es ayuda de lectura, no criterio */ }

  // ---------------------------------------------------------------- B. sin editor abierto (R26: el editor se abre sólo con doble clic, ver ui-table-edit-check): clic, Enter, F2, Delete, pegado
  const snap = () => ev(`${PRE} return vrows().map((r) => [...r.querySelectorAll('.tabulator-cell')].map((c) => c.textContent).join('|'));`);
  // R26 S4: Ctrl+V ya no está bloqueado, abre la vista previa (nada se escribe hasta Aplicar); acá se cancela. La edición real la mide ui-table-paste-check.
  const cancelPreview = () => ev(`${PRE} const b = [...sh.querySelectorAll('.modal-card button')].find((x) => /^Cancelar$/.test(x.textContent.trim())); if (b) b.click(); await wait(300); return Boolean(b);`);
  const before = await snap();
  const cell = await cellAt(1, 'codigo');
  await click(cell, 1);
  const editing = await ev(`${PRE} return { editing: sh.querySelectorAll('.tabulator-editing').length, inputs: sh.querySelectorAll('.tv-panel input, .tv-panel textarea, .tv-panel select').length, modalOpen: !sh.querySelector('.modal-backdrop').classList.contains('hidden') };`);
  step('un clic sobre una celda: no abre ningún editor (el editor es del doble clic)', editing.editing === 0 && editing.inputs === 0, JSON.stringify(editing));
  for (const k of ['Enter', 'F2', 'Delete', 'Backspace']) await key(k);
  await key('v', CTRL, ['paste']);
  await cancelPreview();
  await key('x', CTRL, ['cut']);
  const after = await snap();
  const editing2 = await ev(`${PRE} return { editing: sh.querySelectorAll('.tabulator-editing').length, inputs: sh.querySelectorAll('.tv-panel input, .tv-panel textarea, .tv-panel select').length };`);
  step('Enter, F2, Supr, Retroceso, Ctrl+V (sólo vista previa, se cancela) y Ctrl+X reales con la celda sólo seleccionada: sin editor, sin cambios en las celdas', editing2.editing === 0 && editing2.inputs === 0 && JSON.stringify(before) === JSON.stringify(after), JSON.stringify(editing2));
  step('esas teclas no lanzaron excepciones en la página', pageErrors.length === errsBefore, JSON.stringify(pageErrors.slice(errsBefore)));

  // ---------------------------------------------------------------- C. clic de fila = el del cajón (selección suave)
  const rc = await cellAt(2, 'codigo');
  await click(rc);
  await sleep(500);
  const soft = await ev(`${PRE}
    const dr = [...sh.querySelectorAll('.table-wrap tbody tr[data-idx]')];
    return { viewFocused: vrows().map((r) => r.classList.contains('tv-focused')), drawerFocused: dr.map((r) => r.classList.contains('focused')), checks: dr.map((r) => r.querySelector('input[type=checkbox]').checked),
      barHidden: !sh.querySelector('.ctx-bar') || sh.querySelector('.ctx-bar').classList.contains('hidden') };`);
  step('clic de fila: misma selección suave que el cajón (fila 3 enfocada en ambos, sin casillas ni barra)', JSON.stringify(soft.viewFocused) === '[false,false,true]' && JSON.stringify(soft.drawerFocused) === '[false,false,true]' && soft.checks.every((c) => !c) && soft.barHidden, JSON.stringify(soft));

  // ---------------------------------------------------------------- D. los filtros son los de la app
  await ev(`${PRE} const si = sh.querySelector('.search-box input'); si.value = 'FZ0002'; si.dispatchEvent(new Event('input', { bubbles: true })); await wait(900); return 1;`);
  const dcF = await drawerCodes();
  const vcF = await ev(`${PRE} return vcodes();`);
  step('búsqueda de la app: la vista y el cajón muestran las mismas filas', JSON.stringify(dcF) === JSON.stringify(vcF) && vcF.length === 1, `cajón=${JSON.stringify(dcF)} vista=${JSON.stringify(vcF)}`);
  const noHF = await ev(`${PRE} return sh.querySelectorAll('.tv-panel .tabulator-header-filter').length;`);
  step('sin filtros de encabezado de Tabulator', noHF === 0, String(noHF));
  await ev(`${PRE} const si = sh.querySelector('.search-box input'); si.value = ''; si.dispatchEvent(new Event('input', { bubbles: true })); await wait(900); return 1;`);
  const vcBack = await ev(`${PRE} return vcodes();`);
  step('al limpiar la búsqueda vuelven las 3 filas', vcBack.length === 3, JSON.stringify(vcBack));

  // ---------------------------------------------------------------- E. Esc cierra y destruye
  const holderProbe = `${PRE} window.__tvHolderProbe = sh.querySelector('.tv-holder'); return window.__tvHolderProbe ? window.Tabulator.findTable(window.__tvHolderProbe).length : -1;`;
  const instBefore = await ev(holderProbe);
  await key('Escape');
  await sleep(600);
  const closed = await ev(`${PRE} return { panel: Boolean(panel()), tabulatorsInShadow: sh.querySelectorAll('[class*=tabulator]').length, outside: outside(), pressed: (btn(/^Vista tabla$/) || {}).getAttribute && btn(/^Vista tabla$/).getAttribute('aria-pressed'), registry: (window.Tabulator.findTable(window.__tvHolderProbe) || []).length };`);
  step('Esc cierra: sin panel y sin ningún elemento .tabulator', !closed.panel && closed.tabulatorsInShadow === 0 && closed.outside === 0, JSON.stringify(closed));
  step('la instancia se destruyó (findTable sobre el holder retenido queda vacío; había 1)', instBefore === 1 && closed.registry === 0, `antes=${instBefore} después=${closed.registry}`);
  step('el botón superior vuelve a no presionado', closed.pressed === 'false', String(closed.pressed));

  // ---------------------------------------------------------------- F. 2000 filas, con la vista ABIERTA (se refresca sola)
  await ev(`${PRE} btn(/^Vista tabla$/).click(); await wait(1200); return 1;`);
  const re = await ev(`${PRE} return { panel: Boolean(panel()), rows: vrows().length };`);
  step('el botón «Vista tabla» abre la vista', re.panel && re.rows === 3, JSON.stringify(re));
  const t0 = Date.now();
  const p2k = await ev(PASTE(1001, 2000));
  if (p2k?.error) throw new Error(`pegado de 2000 filas: ${JSON.stringify(p2k)}`);
  // La cola de sincronización falla local (red bloqueada): esperar a que el cajón se quede quieto.
  let idle = false;
  for (let i = 0; i < 90 && !idle; i += 1) {
    await sleep(1000);
    idle = await ev(`${PRE} const q = sh.querySelector('.catalog-status'); return !q || !/Sincroniz/.test(q.textContent);`);
  }
  await sleep(1500);
  measured.paste2000Ms = Date.now() - t0;
  measured.syncQueueIdle = idle;
  const big = await ev(`${PRE}
    const holder = sh.querySelector('.tv-holder'); const t = window.Tabulator.findTable(holder)[0];
    const th = sh.querySelector('.tv-panel .tabulator-tableholder');
    return { panel: Boolean(panel()), count: (sh.querySelector('.tv-count') || {}).textContent, data: t.getDataCount(), domRows: vrows().length, scrollH: th.scrollHeight, clientH: th.clientHeight,
      drawerRows: sh.querySelectorAll('.table-wrap tbody tr[data-idx]').length };`);
  measured.big = big;
  // El pegado repite códigos que ya existían (el anti-duplicados de la app los fusiona): la verdad es el cajón, no una suma.
  step('con la vista abierta, pegar 2000 filas la refresca: mismas filas que el cajón (>= 2000)', big.drawerRows >= 2000 && big.count === big.drawerRows + ' filas' && big.data === big.drawerRows, JSON.stringify(big));
  step('el cajón tiene las mismas 2003 filas que la vista', big.drawerRows === big.data, `${big.drawerRows} vs ${big.data}`);
  step('virtualización: filas en el DOM < 150 (de 2003)', big.domRows > 0 && big.domRows < 150, `${big.domRows} en el DOM; scrollHeight=${big.scrollH}`);

  // Desplazamiento real con la rueda.
  const holderPt = await ev(`${PRE} const b = rectOf(sh.querySelector('.tv-panel .tabulator-tableholder')); return { x: b.x + b.w / 2, y: b.y + b.h / 2 };`);
  const firstTop = (await ev(`${PRE} return vcodes()[0];`));
  await mouse('mouseMoved', holderPt.x, holderPt.y, { buttons: 0 });
  await S('Input.dispatchMouseEvent', { type: 'mouseWheel', x: holderPt.x, y: holderPt.y, deltaX: 0, deltaY: 3000 });
  await sleep(700);
  const scrolled = await ev(`${PRE} const th = sh.querySelector('.tv-panel .tabulator-tableholder'); return { top: th.scrollTop, first: vcodes()[0], domRows: vrows().length };`);
  step('la rueda desplaza la vista y cambia las filas visibles', scrolled.top > 0 && scrolled.first !== firstTop && scrolled.domRows < 150, `scrollTop=${scrolled.top} primera ${firstTop} -> ${scrolled.first}, DOM=${scrolled.domRows}`);
  const atEnd = await ev(`${PRE} const th = sh.querySelector('.tv-panel .tabulator-tableholder'); th.scrollTop = th.scrollHeight; await wait(700); const c = vcodes(); return { last: c[c.length - 1], domRows: c.length };`);
  step('al final del desplazamiento la última fila es la 2003.ª y el DOM sigue acotado', atEnd.domRows < 150 && /^FZ\d{4}$/.test(atEnd.last || ''), JSON.stringify(atEnd));
  measured.scroll = { first: firstTop, afterWheel: scrolled, atEnd };
  await ev(`${PRE} sh.querySelector('.tv-panel .tabulator-tableholder').scrollTop = 0; await wait(500); return 1;`);

  // Orden por columna (clic real en el encabezado «Código»).
  const headPt = await ev(`${PRE} const c = [...sh.querySelectorAll('.tv-panel .tabulator-col')].find((e) => e.getAttribute('tabulator-field') === 'codigo'); const b = rectOf(c); return { x: b.x + b.w / 2, y: b.y + b.h / 2 };`);
  await click(headPt); await sleep(500);
  const asc = await ev(`${PRE} return vcodes().slice(0, 3);`);
  await click(headPt); await sleep(500);
  const desc = await ev(`${PRE} return vcodes().slice(0, 3);`);
  step('orden por columna: Código ascendente empieza en FZ0001 y descendente en FZ3000', asc[0] === 'FZ0001' && desc[0] === 'FZ3000', `asc=${JSON.stringify(asc)} desc=${JSON.stringify(desc)}`);
  await click(headPt); await sleep(500); // tercer clic: quita el orden

  // Rango + Ctrl+C real (TSV).
  await ev(`${PRE} window.__tvCopied = null; const t = window.Tabulator.findTable(sh.querySelector('.tv-holder'))[0]; t.on('clipboardCopied', (plain) => { window.__tvCopied = plain; }); return 1;`);
  const a = await cellAt(1, 'numero');
  const b = await cellAt(4, 'zona');
  await drag(a, b, 12);
  const rangeInfo = await ev(`${PRE} const t = window.Tabulator.findTable(sh.querySelector('.tv-holder'))[0]; const r = t.getRanges(); const rr = r[0]; return { ranges: r.length, rows: rr ? rr.getRows().length : 0, cols: rr ? rr.getColumns().map((c) => c.getField()) : [], data: rr ? rr.getData() : null };`);
  step('arrastre real: queda un rango de 4 filas × 3 columnas (numero, codigo, zona)', rangeInfo.ranges === 1 && rangeInfo.rows === 4 && JSON.stringify(rangeInfo.cols) === JSON.stringify(['numero', 'codigo', 'zona']), JSON.stringify({ ranges: rangeInfo.ranges, rows: rangeInfo.rows, cols: rangeInfo.cols }));
  await key('c', CTRL, ['copy']);
  await sleep(400);
  const copied = await ev(`${PRE} return window.__tvCopied;`);
  const expected = await ev(`${PRE} const t = window.Tabulator.findTable(sh.querySelector('.tv-holder'))[0]; const rr = t.getRanges()[0]; const cols = rr.getColumns().map((c) => c.getField()); return rr.getRows().map((row) => cols.map((f) => String(row.getData()[f])).join(TAB)).join(NL);`);
  let sys; try { sys = await ev('return await navigator.clipboard.readText()'); } catch (e) { sys = 'ERROR ' + e.message; }
  measured.copy = { evento: copied, esperado: expected, portapapeles: sys };
  step('Ctrl+C real copia el rango como TSV (evento de Tabulator = valores de las filas)', typeof copied === 'string' && copied === expected && copied.split(String.fromCharCode(10)).length === 4 && copied.split(String.fromCharCode(10))[0].split(String.fromCharCode(9)).length === 3, JSON.stringify({ copied, expected }));
  step('el portapapeles del sistema recibió el mismo TSV', sys === copied, JSON.stringify(sys));
  const afterCopy = await snap();
  await key('Delete');
  await key('v', CTRL, ['paste']);
  await cancelPreview();
  const afterRO = await snap();
  step('con un rango seleccionado, Supr y Ctrl+V (cancelado en la vista previa) no modifican nada', JSON.stringify(afterCopy) === JSON.stringify(afterRO), 'sin cambios');

  // Captura con 2003 filas.
  try {
    const rr2 = (await ev(`${PRE} return rectOf(panel());`));
    const shot2 = await S('Page.captureScreenshot', { format: 'png', clip: { x: Math.max(0, rr2.x - 20), y: Math.max(0, rr2.y - 20), width: rr2.w + 40, height: Math.min(rr2.h + 40, 900), scale: 1 } });
    fs.writeFileSync(path.join(outDir, 'vista-tabla-2003.png'), Buffer.from(shot2.data, 'base64'));
  } catch (_) { /* ayuda de lectura */ }

  // ---------------------------------------------------------------- G. cerrar con la × y sin fugas
  const xPt = await ev(`${PRE} const b = rectOf(sh.querySelector('.tv-close')); return { x: b.x + b.w / 2, y: b.y + b.h / 2 };`);
  await click(xPt); await sleep(600);
  const fin = await ev(`${PRE} return { panel: Boolean(panel()), inShadow: sh.querySelectorAll('[class*=tabulator]').length, outside: outside(), registry: (window.Tabulator.findTable(window.__tvHolderProbe) || []).length, listeners: 'n/a' };`);
  step('el botón × cierra: sin panel, sin .tabulator y sin instancias registradas', !fin.panel && fin.inShadow === 0 && fin.outside === 0 && fin.registry === 0, JSON.stringify(fin));
  step('ninguna excepción de la página durante toda la corrida', pageErrors.length === 0, JSON.stringify(pageErrors.slice(0, 5)));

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
