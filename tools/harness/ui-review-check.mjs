#!/usr/bin/env node
// Render real del historial visible y de «Por revisar» (R26·S5-S6): marca de procedencia en la Vista tabla, panel «Historial»
// (pre-filtrado, fecha DD-MM-AAAA, motivo editable) y lista «Por revisar» con sus acciones, en la página real de GNAT
// (sólo lectura sobre GNAT; datos sintéticos FZ####, cargados por «Abrir archivo» como proyecto JSON con discrepancias sembradas).
// Entrada REAL (CDP Input.*) para doble clic, clic derecho, teclas y Ctrl+Z. Modelado sobre ui-table-edit-check.mjs.
// La red hacia el buscador de GNAT se bloquea: no hay consultas de producción.
//
// Uso: node tools/harness/ui-review-check.mjs <ruta-al-build>
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { cleanupStaleBrowsers, detectBrowser, evaluate, launch, newPage } from './cdp.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const config = JSON.parse(fs.readFileSync(path.join(HERE, 'config.json'), 'utf8'));
const buildDir = process.argv[2] ?? config.extensionDir;
const profileDir = config.profileDir ?? path.join(process.env.LOCALAPPDATA ?? '', 'gnat-harness', 'profile');
const outDir = path.join(process.env.LOCALAPPDATA ?? '.', 'gnat-exp', 'ui-review');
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

  // ---------------------------------------------------------------- proyecto sintético por «Abrir archivo» (JSON de proyecto)
  // Las discrepancias vienen como las guarda la app (gnatMeta.discrepancy / fieldDiscrepancies); coordenadas armadas con join.
  // El perfil del navegador persiste entre corridas: sólo cuentan las entradas de historial creadas en ésta.
  const RUN_AT = new Date(Date.now() - 2000).toISOString();
  const SEED_AT = '2026-12-04T15:30:00.000Z';
  const SEED = (() => {
    const ll = (i) => [['-70', String(6000 + i * 5).padStart(4, '0')].join('.'), ['-33', '4000'].join('.')].map(Number);
    const base = (i, extra) => ({ id: 'r' + i, numero: i + 1, tipo: 'PUNTO', codigo: 'FZ000' + (i + 1), longitud: ll(i)[0], latitud: ll(i)[1], bloqueId: 'T', bloques: ['T'], supervisorId: 'default', estadoEjec: 'pendiente', ...extra });
    const gl = (i) => [ll(i)[0] + 0.0001, ll(i)[1] + 0.0001];
    return JSON.stringify({
      formato: 'CentralityLocal', version: 6, id: 'rev-synth', nombre: 'Revision sintetica',
      registros: [
        base(0, { syncNote: 'Tu coord. no coincide con GNAT.', fieldMeta: { codigo: { origin: 'gnat', at: SEED_AT }, numero: { origin: 'user', at: SEED_AT } }, gnatMeta: { gnatLonLat: gl(0), discrepancy: { kind: 'coordenada', distance: 14, gnatLonLat: gl(0) }, fieldDiscrepancies: [] } }),
        base(1, { syncNote: 'Tu coord. no coincide con GNAT.', gnatMeta: { gnatLonLat: gl(1), discrepancy: { kind: 'coordenada', distance: 2.5, gnatLonLat: gl(1) }, fieldDiscrepancies: [] } }),
        base(2, { tipoEquipo: 'Mio', syncNote: 'x', fieldMeta: { tipoEquipo: { origin: 'user', at: SEED_AT } }, gnatMeta: { discrepancy: null, fieldDiscrepancies: [{ field: 'tipoEquipo', current: 'Mio', gnat: 'Equipo GNAT' }] } }),
        base(3, { fieldMeta: { codigo: { origin: 'import', at: SEED_AT } } })
      ]
    });
  })();
  const start = await ev(`${PRE} const s = btn(/Empezar en mapa vac/i); if (s) { s.click(); await wait(900); } return { started: Boolean(s) };`);
  const imp = await ev(`${PRE}
    const input = sh.querySelector('input[type=file]'); if (!input) return { error: 'sin input de archivo' };
    const dt = new win.DataTransfer(); dt.items.add(new win.File([${JSON.stringify(SEED)}], 'seed.json', { type: 'application/json' }));
    input.files = dt.files; input.dispatchEvent(new win.Event('change', { bubbles: true })); await wait(1500);
    return { ok: true };`);
  if (imp?.error) throw new Error('importar el proyecto sintético: ' + JSON.stringify(imp));
  await sleep(1000);
  const reviewBtn = () => ev(`${PRE} const b = [...sh.querySelectorAll('button')].find((x) => x.textContent.trim().startsWith('Por revisar')); return b ? b.textContent.trim().split(' ').filter(Boolean).join(' ') : null;`);
  const idbEntries = () => ev(`${PRE}
    const db = await new Promise((res, rej) => { const r = win.indexedDB.open('CentralityLocalV10'); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
    const all = await new Promise((res) => { const r = db.transaction('gnat_history', 'readonly').objectStore('gnat_history').getAll(); r.onsuccess = () => res(r.result); });
    db.close(); return all.filter((e) => e.at >= ${JSON.stringify(RUN_AT)}).map((e) => ({ id: e.id, at: e.at, code: e.pointCode, field: e.field, action: e.action, batch: e.batchId, reason: e.reason, origin: e.origin }));`);

  const b0 = await reviewBtn();
  step('el botón «Por revisar (n)» está visible y cuenta 3 discrepancias (2 de coordenada + 1 de campo)', b0 === 'Por revisar (3)', b0);

  // ---------------------------------------------------------------- Vista tabla: marca de procedencia
  await ev(`${PRE} doc.dispatchEvent(new win.KeyboardEvent('keydown', { key: 'v', bubbles: true, cancelable: true })); await wait(1200); return 1;`);
  await ev(`${PRE} const chip = [...sh.querySelectorAll('.chip')].find((c) => /^Columnas/.test(c.textContent.trim())); if (!chip) return { error: 'sin chip Columnas' }; chip.click(); await wait(400);
    for (const id of ['estado', 'dist', 'coci']) { const cb = sh.querySelector('#col-cb-' + id); if (cb && !cb.checked) cb.click(); await wait(150); } return 1;`);
  await click(await ev(`${PRE} const b = rectOf(sh.querySelector('.tv-title')); return { x: b.x + b.w / 2, y: b.y + b.h / 2 };`));
  await sleep(500);
  const fmt = `const f = (iso) => { const d = new Date(iso); const p = (n) => String(n).padStart(2, '0'); return p(d.getDate()) + '-' + p(d.getMonth() + 1) + '-' + d.getFullYear() + ' ' + p(d.getHours()) + ':' + p(d.getMinutes()); };`;
  const DATE_RX = '[0-9][0-9]-[0-9][0-9]-[0-9][0-9][0-9][0-9] [0-9][0-9]:[0-9][0-9]';
  const dateRx = new RegExp('^' + DATE_RX + '$');
  const marks = await ev(`${PRE} ${fmt}
    const cellOf = (code, field) => { const i = vcodes().indexOf(code); const r = vrows()[i]; return r && r.querySelector('[tabulator-field=' + field + ']'); };
    const mk = (c) => { const m = c && c.querySelector('.tv-prov'); return m ? { letter: m.getAttribute('data-o'), title: m.getAttribute('title'), text: c.textContent.trim() } : null; };
    const lockedWithMark = [...sh.querySelectorAll('.tv-panel .tv-locked .tv-prov')].length;
    return { f: f(${JSON.stringify(SEED_AT)}), gnat: mk(cellOf('FZ0001', 'codigo')), user: mk(cellOf('FZ0001', 'numero')), imp: mk(cellOf('FZ0004', 'codigo')), none: mk(cellOf('FZ0002', 'numero')), lockedWithMark, lockedCells: sh.querySelectorAll('.tv-panel .tv-locked').length };`);
  measured.marks = marks;
  step('celda con dato de GNAT: marca «G» con tooltip «Viene de GNAT · DD-MM-AAAA HH:MM»', marks.gnat && marks.gnat.letter === 'G' && marks.gnat.title === 'Viene de GNAT · ' + marks.f && dateRx.test(marks.f), JSON.stringify(marks.gnat));
  step('celda editada por el usuario: marca «U» «Editado por usuario · fecha»; importada: «I» «Importado · fecha»', marks.user && marks.user.letter === 'U' && marks.user.title === 'Editado por usuario · ' + marks.f && marks.imp && marks.imp.letter === 'I' && marks.imp.title === 'Importado · ' + marks.f, JSON.stringify([marks.user, marks.imp]));
  step('la marca no altera el texto de la celda (copiar/ordenar) y sin procedencia no hay marca', marks.user.text === '1' && marks.none === null, JSON.stringify([marks.user, marks.none]));
  step('las columnas derivadas/bloqueadas (candado) no llevan marca', marks.lockedCells > 0 && marks.lockedWithMark === 0, JSON.stringify({ celdas: marks.lockedCells, conMarca: marks.lockedWithMark }));


  // ---------------------------------------------------------------- editar una celda y preguntar «¿esto cuándo cambió?»
  const rowIndex = (code) => ev(`${PRE} return vcodes().indexOf(${JSON.stringify(code)});`);
  const editCell = async (code, f, text) => {
    const c = await cellAt(await rowIndex(code), f);
    await click(c, 2);
    await key('a', CTRL, ['selectAll']);
    await S('Input.insertText', { text });
    await key('Enter');
    await sleep(600);
  };
  await editCell('FZ0002', 'numero', '77');
  const edited = await ev(`${PRE} ${fmt}
    const i = vcodes().indexOf('FZ0002'); const c = vrows()[i].querySelector('[tabulator-field=numero]'); const m = c.querySelector('.tv-prov');
    return { text: c.textContent.trim(), letter: m && m.getAttribute('data-o'), title: m && m.getAttribute('title'), now: f(new Date().toISOString()) };`);
  step('tras editar una celda aparece «U» con la fecha de ahora (DD-MM-AAAA HH:MM)', edited.text === '77' && edited.letter === 'U' && (edited.title || '').startsWith('Editado por usuario · ') && dateRx.test((edited.title || '').slice(22)) && (edited.title || '').slice(22, 32) === edited.now.slice(0, 10), JSON.stringify(edited));
  await sleep(600);
  const ctxPt = await cellAt(await rowIndex('FZ0002'), 'numero');
  await mouse('mouseMoved', ctxPt.x, ctxPt.y, { buttons: 0 });
  await S('Input.dispatchMouseEvent', { type: 'mousePressed', x: ctxPt.x, y: ctxPt.y, button: 'right', buttons: 2, clickCount: 1 });
  await S('Input.dispatchMouseEvent', { type: 'mouseReleased', x: ctxPt.x, y: ctxPt.y, button: 'right', buttons: 0, clickCount: 1 });
  await sleep(500);
  const ctxItem = await ev(`${PRE} const b = sh.querySelector('.tv-ctx-history'); if (!b) return { error: 'sin acción en el menú', popovers: sh.querySelectorAll('.popover').length }; const t = b.textContent; b.click(); await wait(900); return { t };`);
  step('clic derecho en una celda ofrece «Ver historial de este dato»', ctxItem && (ctxItem.t || '').includes('Ver historial de este dato'), JSON.stringify(ctxItem));
  const panelInfo = await ev(`${PRE}
    const card = sh.querySelector('.hist-panel'); if (!card) return { error: 'el panel no abrió' };
    const rows = [...card.querySelectorAll('.hist-row')].map((r) => [...r.children].map((td) => td.textContent.trim()));
    return { rows, chip: (card.querySelector('.hist-chip') || {}).textContent, field: card.querySelector('.hist-f-field').value, heads: [...card.querySelectorAll('th')].map((t) => t.textContent) };`);
  measured.panel = panelInfo;
  const pr = panelInfo.rows || [];
  step('el panel abre ya filtrado por ese punto y campo, con fecha DD-MM-AAAA HH:MM, código, campo, antes → después, origen, acción y lote', !panelInfo.error && pr.length >= 1 && pr.every((r) => r[1] === 'FZ0002' && r[2] === 'N°') && dateRx.test(pr[0][0]) && pr[0][3].includes('→') && pr[0][4] === 'Usuario' && pr[0][5].includes('Vista tabla') && pr[0][6].startsWith('tabla') && (panelInfo.chip || '').includes('FZ0002') && panelInfo.field === 'numero' && panelInfo.heads.includes('Motivo'), JSON.stringify(panelInfo));
  const motivo = await ev(`${PRE}
    const inp = sh.querySelector('.hist-panel .hist-reason'); if (!inp) return { error: 'sin campo de motivo' };
    inp.value = '  Corregido en terreno  '; inp.dispatchEvent(new win.Event('change', { bubbles: true })); await wait(700); return { ok: true };`);
  const afterReason = (await idbEntries()).filter((e) => e.field === 'numero' && e.code === 'FZ0002');
  step('editar el motivo lo guarda en la entrada del historial (almacén)', !motivo.error && afterReason.some((e) => e.reason === 'Corregido en terreno'), JSON.stringify(afterReason));
  const filt = await ev(`${PRE}
    const card = sh.querySelector('.hist-panel'); const set = (el, v) => { el.value = v; el.dispatchEvent(new win.Event('change', { bubbles: true })); };
    set(card.querySelector('.hist-f-origin'), 'gnat'); await wait(700);
    const gnatRows = card.querySelectorAll('.hist-row').length;
    set(card.querySelector('.hist-f-origin'), ''); await wait(500);
    set(card.querySelector('.hist-f-from'), '99-99-2026'); await wait(400);
    const err = card.querySelector('.hist-error').textContent;
    set(card.querySelector('.hist-f-from'), '01-01-2020'); set(card.querySelector('.hist-f-to'), '01-01-2021'); await wait(700);
    const oldRows = card.querySelectorAll('.hist-row').length;
    set(card.querySelector('.hist-f-to'), ''); set(card.querySelector('.hist-f-from'), ''); await wait(700);
    const unpoint = card.querySelector('.hist-unpoint'); if (unpoint) { unpoint.click(); await wait(700); }
    return { gnatRows, err, oldRows, allRows: card.querySelectorAll('.hist-row').length };`);
  step('filtros: por origen, fecha inválida avisa el formato, rango antiguo vacío, quitar el punto muestra todo', filt.gnatRows === 0 && filt.err.includes('DD-MM-AAAA') && filt.oldRows === 0 && filt.allRows >= 1, JSON.stringify(filt));
  const closeModalBtn = () => ev(`${PRE} const c = [...sh.querySelectorAll('.modal-card button')].find((b) => b.textContent.trim() === 'Cerrar'); if (c) c.click(); await wait(300); return 1;`);
  await closeModalBtn();
  const headBtn = await ev(`${PRE} const b = sh.querySelector('.tv-panel .tv-hist'); if (!b) return { error: 'sin botón Historial en la cabecera' }; b.click(); await wait(800); return { ok: Boolean(sh.querySelector('.hist-panel')) };`);
  await closeModalBtn();
  step('el botón «Historial» de la cabecera de la Vista tabla abre el panel', headBtn && headBtn.ok === true, JSON.stringify(headBtn));


  // ---------------------------------------------------------------- «Por revisar»
  const openReview = () => ev(`${PRE} const b = [...sh.querySelectorAll('button')].find((x) => x.textContent.trim().startsWith('Por revisar')); b.click(); await wait(700); const card = sh.querySelector('.rev-panel'); if (!card) return { error: 'no abrió' };
    return { rows: [...card.querySelectorAll('.rev-row')].map((r) => ({ code: r.querySelector('.rev-code').textContent, text: r.querySelector('.rev-text').textContent, buttons: [...r.querySelectorAll('button')].map((x) => x.textContent.trim()) })), count: card.querySelector('.rev-batch-count').textContent, x: card.querySelector('.rev-x').value };`);
  const clickRow = (code, cls) => ev(`${PRE} const r = [...sh.querySelectorAll('.rev-row')].find((x) => x.querySelector('.rev-code').textContent === '${code}'); if (!r) return { error: 'sin fila' }; r.querySelector('.${cls}').click(); await wait(900); return { ok: true };`);
  const r0 = await openReview();
  measured.review0 = r0;
  const rf1 = (r0.rows || []).find((r) => r.code === 'FZ0001');
  step('la lista muestra la discrepancia sembrada de 14 m y sus tres acciones', r0.rows && r0.rows.length === 3 && rf1 && rf1.text.includes('14 m') && JSON.stringify(rf1.buttons) === JSON.stringify(['Aceptar GNAT', 'Mantener el mío', 'Ir al punto']), JSON.stringify(r0));
  step('muestra la discrepancia de campo «mío vs GNAT»', (r0.rows || []).some((r) => r.code === 'FZ0003' && r.text.includes('Tipo de equipo') && r.text.includes('mío «Mio»') && r.text.includes('GNAT «Equipo GNAT»')), JSON.stringify(r0.rows));
  step('el lote parte en 3 m y adelanta el conteo (1 de 2 coordenadas: la de 2,5 m)', r0.x === '3' && r0.count.includes('Se aceptan 1 de 2 coordenadas'), JSON.stringify([r0.x, r0.count]));
  const counts = await ev(`${PRE} const card = sh.querySelector('.rev-panel'); const x = card.querySelector('.rev-x'); const out = {};
    for (const v of ['1', '20', '2,5', 'abc']) { x.value = v; x.dispatchEvent(new win.Event('input', { bubbles: true })); await wait(150); out[v] = card.querySelector('.rev-batch-count').textContent + '|' + card.querySelector('.rev-batch-apply').disabled; }
    x.value = '3'; x.dispatchEvent(new win.Event('input', { bubbles: true })); await wait(150); return out;`);
  step('el conteo respeta el umbral: 1 m→0, 20 m→2, 2,5→0 (estricto), inválido→aviso y botón apagado', counts['1'].includes('aceptan 0 de 2') && counts['20'].includes('aceptan 2 de 2') && counts['2,5'].includes('aceptan 0 de 2') && counts['abc'].endsWith('true') && counts['abc'].includes('metros'), JSON.stringify(counts));
  // Mantener el mío: sale de la lista, un solo lote de historial, un solo Ctrl+Z lo restaura
  const histBefore = (await idbEntries()).length;
  await clickRow('FZ0001', 'rev-keep');
  const bKeep = await reviewBtn();
  const afterKeep = await ev(`${PRE} return [...sh.querySelectorAll('.rev-row .rev-code')].map((x) => x.textContent);`);
  await closeModalBtn();
  const keepEntries = (await idbEntries()).filter((e) => (e.action || '').includes('Mantener el mío'));
  const keepBatches = new Set(keepEntries.map((e) => e.batch));
  step('«Mantener el mío» quita la discrepancia de la lista y del contador', !afterKeep.includes('FZ0001') && afterKeep.length === 2 && bKeep === 'Por revisar (2)', JSON.stringify({ rows: afterKeep, boton: bKeep }));
  step('registró UNA entrada en UN lote de historial (aunque no cambia el valor)', keepEntries.length === 1 && keepBatches.size === 1 && keepEntries[0].code === 'FZ0001' && keepEntries[0].field === 'geometry' && (await idbEntries()).length === histBefore + 1, JSON.stringify(keepEntries));
  await key('z', CTRL);
  await sleep(900);
  const bUndo = await reviewBtn();
  const rUndo = await openReview();
  await closeModalBtn();
  step('un solo Ctrl+Z restaura la discrepancia (lista y contador)', bUndo === 'Por revisar (3)' && (rUndo.rows || []).some((r) => r.code === 'FZ0001'), JSON.stringify({ boton: bUndo, rows: (rUndo.rows || []).map((r) => r.code) }));
  // Lote por umbral: sólo FZ0002 (2,5 m < 3); FZ0001 (14 m) queda. Un lote, un Ctrl+Z.
  await openReview();
  await ev(`${PRE} sh.querySelector('.rev-batch-apply').click(); await wait(900); return 1;`);
  const afterBatch = await ev(`${PRE} return [...sh.querySelectorAll('.rev-row .rev-code')].map((x) => x.textContent).sort();`);
  await closeModalBtn();
  const batchEntries = (await idbEntries()).filter((e) => (e.action || '').includes('Aceptar GNAT'));
  const batchIds = new Set(batchEntries.map((e) => e.batch));
  step('el lote con X = 3 acepta sólo la de 2,5 m; la de 14 m y la de campo siguen en la lista', JSON.stringify(afterBatch) === JSON.stringify(['FZ0001', 'FZ0003']), JSON.stringify(afterBatch));
  step('el lote escribió UN lote de historial (coordenada de FZ0002, origen GNAT)', batchEntries.length >= 1 && batchIds.size === 1 && batchEntries.every((e) => e.code === 'FZ0002' && e.field === 'geometry' && e.origin === 'gnat') && [...batchIds][0].includes('revisionlote'), JSON.stringify(batchEntries));
  await key('z', CTRL);
  await sleep(900);
  const bBatchUndo = await reviewBtn();
  step('un solo Ctrl+Z deshace todo el lote', bBatchUndo === 'Por revisar (3)', bBatchUndo);
  // Campo: Mantener el mío; Ir al punto
  await openReview();
  await clickRow('FZ0003', 'rev-keep');
  const bField = await reviewBtn();
  await closeModalBtn();
  const fieldEntries = (await idbEntries()).filter((e) => e.code === 'FZ0003' && (e.action || '').includes('Mantener el mío'));
  step('«Mantener el mío» en una discrepancia de campo la quita y deja su entrada de historial', bField === 'Por revisar (2)' && fieldEntries.length === 1 && fieldEntries[0].field === 'tipoEquipo', JSON.stringify({ boton: bField, fieldEntries }));
  await openReview();
  await clickRow('FZ0001', 'rev-go');
  const go = await ev(`${PRE} return { open: Boolean(sh.querySelector('.rev-panel')) };`);
  step('«Ir al punto» cierra la lista y lleva al punto', go.open === false, JSON.stringify(go));
  const info = await ev(`${PRE} const arch = [...sh.querySelectorAll('button, .chip')].find((x) => x.textContent.trim() === 'Archivo'); if (!arch) return { error: 'sin menu Archivo' }; arch.click(); await wait(500); const it = [...sh.querySelectorAll('.pop-item')].find((x) => x.textContent.includes('Info (')); if (!it) return { error: 'sin item Info' }; it.click(); await wait(2000); const t = (sh.querySelector('.modal-card') || {}).textContent || ''; const i = t.indexOf('Por revisar (discrepancias con GNAT)'); const c = [...sh.querySelectorAll('.modal-card button')].find((x) => x.textContent.trim() === 'Cerrar'); if (c) c.click(); return { has: i >= 0, line: i >= 0 ? t.slice(i, i + 90) : '' };`);
  step('la pantalla Info trae la línea «Por revisar» con la cantidad', info.has === true && /[0-9]/.test(info.line), JSON.stringify(info));
  step('ninguna excepción de la página durante el recorrido', pageErrors.length === 0, JSON.stringify(pageErrors));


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
