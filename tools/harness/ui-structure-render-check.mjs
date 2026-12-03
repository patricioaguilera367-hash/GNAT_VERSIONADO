#!/usr/bin/env node
// Render real de la estructura de la interfaz (R25b · S6-S8), en la página real de GNAT (sólo lectura sobre GNAT).
// Datos sintéticos (F000001-F000007, coordenadas inventadas y armadas sin decimales literales) cargados por el flujo
// «Pegar tabla» en dos lotes (zona D y zona T, con supervisores y estados distintos); sin capturas. Mide el DOM:
//   S6 el segmentado Todos|Postes|Aperturas cambia las filas visibles como los chips de antes (2 aperturas, 5 postes, 7 en total);
//      zona + estado = dos fichas; quitar una ficha quita el filtro; «Limpiar todo» deja todo; «Columnas» es un ícono que
//      abre su popover; no quedan píldoras .chip;
//   S7 el bloque «Catálogo GNAT» (colapsado por defecto, rotulado al expandir) y sin franja «GNAT · n/m» ni píldoras;
//   S8 la barra superior en capas, una sola fila a 1180 y 1600 px (y con íconos a 1000 px), sin «Zonas» ni «Red MT»,
//      y «Polígonos de zona» bajo Vista.
// Modelado sobre ui-polish-render-check.mjs (mismo arranque CDP y mismo flujo de datos).
//
// Uso: node tools/harness/ui-structure-render-check.mjs <ruta-al-build>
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
  if (!btn(/Pegar tabla|c[oó]digos desde Excel/i)) { arch.click(); await wait(600); } // tras el primer lote el menú puede quedar «abierto» para el ancla: otro clic lo reabre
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

const rows = () => [...sh.querySelectorAll('.table-wrap tbody tr')].filter((tr) => tr.querySelector('input[type=checkbox]'));
const codes = () => rows().map((tr) => (tr.textContent.match(/F00000[0-9]/) || [''])[0]).sort();
const out = { rowsLoaded: rows().length, steps: [] };
const step = (name, ok, value) => out.steps.push({ name, ok: Boolean(ok), value });
const closePops = () => sh.querySelectorAll('.popover').forEach((p) => p.remove());
const seg = () => [...sh.querySelectorAll('.seg .seg-btn')];
const segBtn = (t) => seg().find((b) => b.textContent.trim() === t);
const tokens = () => [...sh.querySelectorAll('.filter-tokens .ftoken')].map((t) => t.firstElementChild.textContent.trim());
const tokenRowHidden = () => { const r = sh.querySelector('.filter-tokens'); return !r || getComputedStyle(r).display === 'none'; };
const dd = (rx) => [...sh.querySelectorAll('.filter-dd .fbtn')].find((b) => rx.test(b.textContent.trim()));
const ddTexts = () => JSON.stringify([...sh.querySelectorAll('.filter-dd .fbtn')].map((b) => b.textContent.trim()));
sh.querySelectorAll('.legend').forEach((l) => l.classList.add('hidden'));
closePops();
step('datos: 7 filas en dos lotes', rows().length === 7, String(rows().length));

// Dos aperturas (F000002 en D, F000006 en T) por el menú contextual, como el usuario.
for (const code of ['F000002', 'F000006']) {
  const tr = rows().find((r) => r.textContent.includes(code)); if (!tr) return { ...out, error: 'sin fila ' + code };
  tr.dispatchEvent(new win.MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 200, clientY: 200 })); await wait(500);
  const mk = [...sh.querySelectorAll('.popover button')].find((b) => /^Marcar como apertura/.test(b.textContent.trim()));
  if (!mk) return { ...out, error: 'sin «Marcar como apertura» en ' + code };
  mk.click(); await wait(600);
}
closePops();

// S6 (a) — alcance: segmentado, cableado a los mismos filtros de tipo de antes
step('S6a: el segmentado es Todos | Postes | Aperturas (más «Red (n)» sólo si hay postes de red en el perfil)', JSON.stringify(seg().map((b) => b.textContent.trim()).slice(0, 3)) === JSON.stringify(['Todos', 'Postes', 'Aperturas']) && seg().length <= 4 && (seg().length === 3 || /^Red \\(\\d+\\)$/.test(seg()[3].textContent.trim())), JSON.stringify(seg().map((b) => b.textContent.trim())));
step('S6a: Todos elegido de inicio, 7 filas y sin fila de fichas', segBtn('Todos').getAttribute('aria-pressed') === 'true' && rows().length === 7 && tokenRowHidden(), String(rows().length));
segBtn('Aperturas').click(); await wait(500);
step('S6a: Aperturas deja sólo las 2 aperturas (F000002, F000006)', JSON.stringify(codes()) === JSON.stringify(['F000002', 'F000006']), JSON.stringify(codes()));
step('S6a: una sola opción elegida (Aperturas) y sin ficha duplicada', seg().filter((b) => b.getAttribute('aria-pressed') === 'true').map((b) => b.textContent.trim()).join() === 'Aperturas' && tokenRowHidden(), JSON.stringify(tokens()));
segBtn('Postes').click(); await wait(500);
step('S6a: Postes deja los 5 postes', rows().length === 5 && !codes().includes('F000002') && !codes().includes('F000006'), JSON.stringify(codes()));
segBtn('Todos').click(); await wait(500);
step('S6a: Todos vuelve a las 7 filas', rows().length === 7, String(rows().length));
step('S6a: ya no hay píldoras .chip ni «Columnas» entre los filtros', sh.querySelectorAll('button.chip').length === 0 && ![...sh.querySelectorAll('.filter-bar button')].some((b) => /^Columnas/.test(b.textContent.trim())), '');

// S6 (b) — desplegables con insignia
step('S6b: desplegables Supervisor ▾, Zonas ▾ y Estados ▾ sin insignia', ['Supervisor ▾', 'Zonas ▾', 'Estados ▾'].every((t) => [...sh.querySelectorAll('.filter-dd .fbtn')].some((b) => b.textContent.trim() === t)), ddTexts());
dd(/^Zonas/).click(); await wait(500);
{
  const pop = sh.querySelector('.popover');
  const lblOf = (d) => (d.querySelector('label') ? d.querySelector('label').textContent.trim() : '');
  const row = pop && [...pop.querySelectorAll('div')].find((d) => d.querySelector('button') && /^D( |$)/.test(lblOf(d)) && d.querySelector('button').textContent.trim() === 'Solo');
  step('S6b: «Zonas» abre el popover de siempre (fila de la zona D con «Solo»)', Boolean(row), pop ? pop.textContent.slice(0, 120) : 'sin popover');
  if (row) { row.querySelector('button').click(); await wait(600); }
}
closePops();
step('S6b: con la zona D sola, Zonas muestra la insignia «Zonas · 1 ▾» y hay 4 filas', Boolean(dd(/^Zonas · 1/)) && rows().length === 4, ddTexts() + ' filas=' + rows().length);
dd(/^Estados/).click(); await wait(500);
for (const id of ['ejecutado', 'en_ejecucion', 'no_aplica']) {
  const cb = sh.querySelector('.popover input[data-status-id="' + id + '"]');
  if (!cb) return { ...out, error: 'sin casilla de estado ' + id };
  cb.click(); await wait(500);
}
closePops();

// S6 (c) — fichas: dos filtros, dos fichas
step('S6c: zona D + estado Pendiente = 2 filas (F000001, F000002)', JSON.stringify(codes()) === JSON.stringify(['F000001', 'F000002']), JSON.stringify(codes()));
const zoneTok = (t) => /^Zona: .*[(]D[)]$/.test(t) || t === 'Zona: D'; // la zona base D se llama «Zona desconectada (D)»
step('S6c: dos fichas «Zona: D» y «Estado: Pendiente»', tokens().length === 2 && zoneTok(tokens()[0]) && tokens()[1] === 'Estado: Pendiente', JSON.stringify(tokens()));
step('S6c: la insignia de Estados cuenta 1 («Estados · 1 ▾»)', Boolean(dd(/^Estados · 1 ▾/)), ddTexts());
step('S6c: cada ficha tiene ✕ con title y aria-label, y hay «Limpiar todo»', [...sh.querySelectorAll('.ftoken-x')].length === 2 && [...sh.querySelectorAll('.ftoken-x')].every((x) => x.title && x.getAttribute('aria-label')) && Boolean(sh.querySelector('.ftoken-clear')), '');
{
  const x = [...sh.querySelectorAll('.ftoken')].find((t) => /^Estado/.test(t.textContent)).querySelector('.ftoken-x'); x.click(); await wait(600);
  step('S6c: quitar la ficha Estado quita ese filtro (4 filas de la zona D, queda la ficha Zona)', rows().length === 4 && tokens().length === 1 && zoneTok(tokens()[0]), JSON.stringify(tokens()) + ' filas=' + rows().length);
}
{
  const si = sh.querySelector('.search-box input'); si.value = 'F000003'; si.dispatchEvent(new Event('input', { bubbles: true })); await wait(700);
  step('S6c: el texto de búsqueda es una ficha («Búsqueda: F000003»)', tokens().some((t) => t === 'Búsqueda: F000003') && rows().length === 1, JSON.stringify(tokens()) + ' filas=' + rows().length);
  const x = [...sh.querySelectorAll('.ftoken')].find((t) => /^Búsqueda/.test(t.textContent)); if (x) { x.querySelector('.ftoken-x').click(); await wait(600); }
  step('S6c: quitar la ficha de búsqueda vacía el buscador', si.value === '' && rows().length === 4, 'valor=' + si.value + ' filas=' + rows().length);
}
sh.querySelector('.ftoken-clear').click(); await wait(700);
step('S6c: «Limpiar todo» deja 7 filas, sin fichas y sin la fila de fichas', rows().length === 7 && tokens().length === 0 && tokenRowHidden(), JSON.stringify(tokens()) + ' filas=' + rows().length);
step('S6c: Todos vuelve a estar elegido', segBtn('Todos').getAttribute('aria-pressed') === 'true', '');

// S6 (d) — Columnas: ícono del encabezado
{
  const cb = sh.querySelector('button[aria-label^="Columnas"]');
  step('S6d: «Columnas» es un botón de sólo ícono con title y aria-label, fuera de las píldoras de filtro', Boolean(cb) && !/[A-Za-zÀ-ÿ]/.test(cb.textContent) && Boolean(cb.title) && !cb.closest('.filter-bar') && Boolean(cb.querySelector('svg')), cb ? cb.outerHTML.slice(0, 120) : 'sin botón');
  if (cb) { cb.click(); await wait(500); }
  step('S6d: el ícono abre el popover «Columnas visibles»', Boolean(sh.querySelector('.popover')) && /Columnas visibles/.test((sh.querySelector('.popover') || {}).textContent || ''), '');
  closePops();
}

// S7 — Catálogo GNAT
{
  const cb = sh.querySelector('.catalog-block');
  const visible = Boolean(cb) && getComputedStyle(cb).display !== 'none';
  step('S7: el bloque «Catálogo GNAT» está visible y colapsado por defecto', visible && /Catálogo GNAT/.test(cb.textContent) && cb.querySelector('.catalog-head').getAttribute('aria-expanded') === 'false' && !cb.querySelector('.catalog-body'), cb ? cb.textContent.slice(0, 120) : 'sin bloque');
  step('S7: la franja «GNAT · n/m» y las píldoras «Precargar (n)» / «Mapear todos los postes» ya no existen', !sh.querySelector('.sync-queue-bar') && ![...sh.querySelectorAll('button')].some((b) => /Mapear todos los postes|^Precargar \\(|^Pausar \\(/.test(b.textContent.trim())), '');
  if (cb) { cb.querySelector('.catalog-head').click(); await wait(400); }
  const body = sh.querySelector('.catalog-body');
  const bs = body ? [...body.querySelectorAll('button')] : [];
  step('S7: expandido trae «Precargar» y «Mapear todos» rotulados (texto, title y aria-label)', ['Precargar', 'Mapear todos'].every((t) => bs.some((b) => b.textContent.trim() === t && b.title && b.getAttribute('aria-label'))), JSON.stringify(bs.map((b) => b.textContent.trim())));
  step('S7: expandido muestra los conteos (postes en caché)', Boolean(body) && /postes en caché/.test(body.textContent), body ? body.textContent.slice(0, 100) : '');
  if (cb) { cb.querySelector('.catalog-head').click(); await wait(300); }
  step('S7: se vuelve a colapsar', !sh.querySelector('.catalog-body'), '');
}

// S8 — barra superior: capas, nombres, Vista ▸ Polígonos de zona
{
  const tb = sh.querySelector('.topbar');
  const txt = (el) => [...el.querySelectorAll('button')].map((b) => b.textContent.trim());
  const g = tb.querySelector('.tb-global'), c = tb.querySelector('.tb-context'), w = tb.querySelector('.tb-window');
  step('S8: capa global = Archivo · nombre · guardado', Boolean(g) && txt(g)[0] === 'Archivo' && Boolean(g.querySelector('.proj-name')) && Boolean(g.querySelector('.save-badge')), g ? JSON.stringify(txt(g)) : 'sin capa');
  step('S8: capa de contexto = Vista · Análisis MT', Boolean(c) && txt(c).length === 2 && txt(c)[0] === 'Vista' && /^Análisis MT/.test(txt(c)[1]), c ? JSON.stringify(txt(c)) : 'sin capa');
  const wt = w ? txt(w) : [];
  const iv = wt.findIndex((t) => t === 'Vista tabla'), ir = wt.findIndex((t) => /^Por revisar/.test(t));
  step('S8: capa de ventana = … Vista tabla, Por revisar (n), separador, minimizar, cerrar', iv >= 0 && ir > iv && wt.length >= 5 && Boolean(w.querySelector('.tb-sep')) && w.lastElementChild.getAttribute('aria-label') === 'Cerrar Centrality Local' && w.lastElementChild.previousElementSibling.getAttribute('aria-label') === 'Minimizar panel', JSON.stringify(wt));
  step('S8: «Por revisar (0)» con el contador visible', wt.some((t) => /^Por revisar \\(0\\)$/.test(t)), JSON.stringify(wt));
  step('S8: la barra no tiene «Zonas» ni «Red MT»', !txt(tb).some((t) => /^Zonas|Red MT/.test(t)), JSON.stringify(txt(tb)));
  const page = [...sh.children].filter((e) => e.tagName !== 'STYLE').map((e) => e.textContent).join(' ');
  step('S8: ningún texto de la interfaz dice «Red MT»', !/Red MT/.test(page), '');
  rows()[0].querySelector('input[type=checkbox]').click(); await wait(500);
  step('S8: con una fila elegida el botón dice «Análisis MT · 1 seleccionado»', txt(tb).some((t) => t === 'Análisis MT · 1 seleccionado'), JSON.stringify(txt(c)));
  { const clr = [...sh.querySelectorAll('.ctx-bar button')].find((b) => /Limpiar selecci/.test(b.textContent)); if (clr) { clr.click(); await wait(400); } }
  const vista = [...tb.querySelectorAll('button')].find((b) => b.textContent.trim() === 'Vista');
  vista.click(); await wait(500);
  const pop = sh.querySelector('.popover');
  const ptxt = pop ? pop.textContent : '';
  step('S8: el menú Vista trae el grupo «Polígonos de zona»', /Polígonos de zona/.test(ptxt), ptxt.slice(0, 200));
  step('S8: el menú Vista ya no tiene un grupo llamado «Zonas»', !/Zonas(?!\\w)/.test(ptxt.replace(/Polígonos de zona/g, '')), ptxt.slice(0, 200));
  closePops();
  // Con un filtro de tipo activo el botón dice cuántos puntos son: se deja así para medir la barra con el rótulo más largo.
  segBtn('Aperturas').click(); await wait(600);
  step('S8: con un filtro y sin selección el botón dice «Análisis MT · 2 visibles»', txt(tb).some((t) => t === 'Análisis MT · 2 visibles'), JSON.stringify(txt(c)));
}
return out;`;

// Mide la barra superior con el ancho de ventana vigente.
const BAR = `
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const frame = document.querySelector('iframe#content');
const doc = frame ? frame.contentDocument : null;
const host = (doc && doc.getElementById('centrality-v10-host')) || document.getElementById('centrality-v10-host');
const sh = host && host.shadowRoot; if (!sh) return { error: 'sin shadowRoot' };
const win = frame ? frame.contentWindow : window;
win.dispatchEvent(new win.Event('resize')); window.dispatchEvent(new Event('resize')); await wait(900);
const tb = sh.querySelector('.topbar');
const vis = [...tb.querySelectorAll('button, input, .save-badge')].filter((e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0; });
const tops = vis.map((e) => { const q = e.getBoundingClientRect(); return q.top + q.height / 2; });
const r = tb.getBoundingClientRect();
const rights = vis.map((e) => e.getBoundingClientRect().right);
const labelsShown = [...tb.querySelectorAll('button > span')].some((s) => !s.classList.contains('rev-badge') && getComputedStyle(s).display !== 'none' && s.textContent.trim().length > 0);
const labelled = [...tb.querySelectorAll('button')].every((b) => (b.getAttribute('title') || '').trim() && (b.getAttribute('aria-label') || '').trim());
return { innerWidth: win.innerWidth, barHeight: Math.round(r.height), barWidth: Math.round(r.width), spreadTop: Math.round(Math.max(...tops) - Math.min(...tops)), overflowX: tb.scrollWidth - tb.clientWidth, maxRight: Math.round(Math.max(...rights)), barRight: Math.round(r.right), compact: tb.classList.contains('tb-compact'), labelsShown, labelled, buttons: vis.length };`;

const browser = await launch({ browserPath: config.browserPath ?? detectBrowser(), profileDir, headless: config.headless ?? true, ignoreCertificateErrors: config.ignoreCertificateErrors ?? false });
let exitCode = 0;
try {
  const page = await newPage(browser.connection, config.startUrl);
  const view = (width) => browser.connection.send('Emulation.setDeviceMetricsOverride', { width, height: 900, deviceScaleFactor: 1, mobile: false }, page.sessionId);
  await view(1600);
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
  const res = await evaluate(browser.connection, page.sessionId, DATA);
  const steps = res?.steps ?? [];
  const bars = {};
  for (const width of [1600, 1180, 1000]) {
    await view(width);
    await new Promise((r) => setTimeout(r, 600));
    const b = await evaluate(browser.connection, page.sessionId, BAR);
    bars[width] = b;
    // 1000 px de ventana dejan a la barra ~300 px junto al buscador de GNAT: allí sólo se exige una fila (sin salto), no que todo quepa.
    const one = !b.error && b.barHeight <= 50 && b.spreadTop < 14 && (width === 1000 || (b.overflowX <= 1 && b.maxRight <= b.barRight + 1));
    steps.push({ name: `S8: a ${width} px la barra superior es una sola fila (alto ${b.barHeight}, dispersión vertical ${b.spreadTop}, desborde ${b.overflowX})`, ok: one, value: JSON.stringify(b) });
    steps.push({ name: `S8: a ${width} px todo botón de la barra tiene title y aria-label`, ok: Boolean(b.labelled), value: '' });
    if (width === 1000) steps.push({ name: 'S8: a 1000 px (bajo ~1100) los rótulos pasan a íconos', ok: b.compact && !b.labelsShown, value: JSON.stringify({ compact: b.compact, labelsShown: b.labelsShown }) });
  }
  const failed = steps.filter((x) => !x.ok);
  console.log(JSON.stringify({ build: buildDir, steps: steps.length, error: res?.error, failed }, null, 2));
  if (!res || res.error || failed.length) exitCode = 1;
} catch (error) {
  console.log(JSON.stringify({ build: buildDir, ok: false, error: String(error.message ?? error) }, null, 2));
  exitCode = 1;
} finally {
  try { browser.close?.(); } catch {}
  cleanupStaleBrowsers(profileDir);
}
process.exit(exitCode);
