#!/usr/bin/env node
// Render real del cajón de la tabla: ¿la agarradera del borde se VE y no está tapada?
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
const cs = getComputedStyle(grip), as = getComputedStyle(grip, '::after');
const gr = grip.getBoundingClientRect();
const mid = sh.elementFromPoint(gr.x + 4, gr.y + gr.height / 2);
const fr = frame ? frame.getBoundingClientRect() : { x: 0, y: 0 };
return { compact: ${compact}, iframeOffset: { x: fr.x, y: fr.y }, drawer: r(drawer), grip: r(grip),
  gripStyle: { display: cs.display, visibility: cs.visibility, opacity: cs.opacity, background: cs.backgroundColor, cursor: cs.cursor, hidden: grip.hidden },
  after: { content: as.content, width: as.width, height: as.height, background: as.backgroundColor, opacity: as.opacity },
  elementAtGripCenter: mid ? mid.tagName + '.' + String(mid.className) : null,
  gripIsTopmost: mid === grip, drawerWidth: drawer.getBoundingClientRect().width };`;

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
  console.log(JSON.stringify({ build: buildDir, results }, null, 2));
  if (results.some((x) => !x || x.error || !x.gripIsTopmost)) exitCode = 1;
} catch (error) {
  console.log(JSON.stringify({ build: buildDir, ok: false, error: String(error.message ?? error) }, null, 2));
  exitCode = 1;
} finally {
  try { browser.close?.(); } catch {}
  cleanupStaleBrowsers(profileDir);
}
process.exit(exitCode);
