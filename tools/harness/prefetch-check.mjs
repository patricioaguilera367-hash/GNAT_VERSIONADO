#!/usr/bin/env node
// Verifica el planificador de precarga (src/prefetch-core.js) y el árbol de prefijos
// (src/enumerate-core.js) con dependencias falsas y fixtures SINTÉTICOS (códigos FZ####,
// coordenadas inventadas). Nunca toca red ni datos reales.
//
//   node tools/harness/prefetch-check.mjs .
//
// exit 0 verde · exit 1 rojo (incluye archivos ausentes)
import fs from "node:fs";
import path from "node:path";

const dir = process.argv[2] || ".";
const fail = [];
const pass = [];
const check = (name, got, want) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  (ok ? pass : fail).push(`${name} → esperado ${JSON.stringify(want)}, obtenido ${JSON.stringify(got)}`);
};
const finish = () => {
  console.log(JSON.stringify({ ok: fail.length === 0, check: "prefetch", pass: pass.length, fail }, null, 2));
  process.exit(fail.length ? 1 : 0);
};

const load = (file, key) => {
  const p = path.join(dir, "src", file);
  let src;
  try { src = fs.readFileSync(p, "utf8"); } catch (err) { fail.push(`no se pudo leer ${p}: ${err.message}`); return null; }
  const w = {};
  new Function("window", "globalThis", src)(w, w);
  if (!w[key]) { fail.push(`${file} no expone ${key}`); return null; }
  return w;
};
const wEnum = load("enumerate-core.js", "__C_ENUMERATE_CORE");
const wPre = load("prefetch-core.js", "__C_PREFETCH_CORE");
if (!wEnum || !wPre) finish();
const enumerate = wEnum.__C_ENUMERATE_CORE;
// El núcleo de precarga lee el árbol de prefijos de window, como en la página.
wPre.__C_ENUMERATE_CORE = enumerate;
const { createPrefetchCore } = wPre.__C_PREFETCH_CORE;

const yieldLoop = async (n = 30) => { for (let i = 0; i < n; i++) await new Promise((r) => setImmediate(r)); };

// Universo sintético: códigos FZ0000..FZ0399 (semillas FZ00, FZ01, FZ02, FZ03).
const mkCodes = (n) => Array.from({ length: n }, (_, i) => "FZ" + String(i).padStart(4, "0"));
const lonlatOf = (code) => [-100 - (Number(code.slice(2)) % 1000) / 1000, -20 - (Number(code.slice(2)) % 1000) / 1000];
const idOf = (code) => 900000 + Number(code.slice(2));

const mkFake = (universe, over = {}) => {
  const clock = { t: 1_000_000, auto: true };
  const stats = { inflight: 0, maxInflight: 0, searches: [], geoBatches: [], saved: [] };
  const guard = async (fn) => {
    stats.inflight++; stats.maxInflight = Math.max(stats.maxInflight, stats.inflight);
    await yieldLoop(2);
    try { return fn(); } finally { stats.inflight--; }
  };
  const fake = {
    noGeo: new Set(),
    now: () => clock.t,
    lastUserActivity: () => 0,
    userBusy: () => false,
    sleep: async (ms) => { if (clock.auto) clock.t += ms; await new Promise((r) => setImmediate(r)); },
    search: (prefix) => guard(() => {
      stats.searches.push(prefix);
      return universe.filter((c) => c.startsWith(prefix)).slice(0, enumerate.SEARCH_LIMIT)
        .map((code) => ({ code, display: `${code} Poste`, objectId: idOf(code), surrogateId: idOf(code), pole: true }));
    }),
    geo: (ids) => guard(() => {
      stats.geoBatches.push(ids.length);
      return ids.map((id) => {
        const code = "FZ" + String(id - 900000).padStart(4, "0");
        return { id, lonlat: fake.noGeo.has(code) ? null : lonlatOf(code) };
      });
    }),
    save: async (entry) => { stats.saved.push(entry); },
    ...over
  };
  return { fake, clock, stats };
};

// 1. siembra
const core0 = createPrefetchCore(mkFake([]).fake);
check("seeds: prefijos únicos de 4 caracteres", core0.seedsFromCodes(["FZ0001", "FZ0002", "FZ0101", "ab", "fz0300x"]), ["FZ00", "FZ01", "FZ03"]);

// 2. corrida completa: una consulta a la vez, lotes ≤150, cada poste a save
{
  const { fake, stats } = mkFake(mkCodes(400));
  await createPrefetchCore(fake).start(["FZ0001", "FZ0101", "FZ0201", "FZ0301"]);
  check("una sola consulta en vuelo", stats.maxInflight, 1);
  check("lotes de geometría ≤150 y más de uno", Math.max(...stats.geoBatches) <= 150 && stats.geoBatches.length >= 3, true);
  check("cada poste llega a save", new Set(stats.saved.map((e) => e.code)).size, 400);
  const e = stats.saved.find((x) => x.code === "FZ0007");
  check("save recibe código y lonlat", [e?.code, e?.lonlat], ["FZ0007", lonlatOf("FZ0007")]);
}

// 3. sin geometría Point no se guarda
{
  const { fake, stats } = mkFake(mkCodes(5));
  fake.noGeo = new Set(["FZ0002"]);
  await createPrefetchCore(fake).start(["FZ0001"]);
  check("sin geometría no llega a save", stats.saved.map((e) => e.code).sort(), ["FZ0000", "FZ0001", "FZ0003", "FZ0004"]);
}

// 4. el árbol se cierra solo: prefijo corto = fin del subárbol
{
  const { fake, stats } = mkFake(mkCodes(5));
  await createPrefetchCore(fake).start(["FZ0001"]);
  check("prefijo corto no se drilla", stats.searches, ["FZ00"]);
}

// 5. cede ante el usuario
{
  let busy = true;
  let last = 0;
  const { fake, clock, stats } = mkFake(mkCodes(5), { userBusy: () => busy, lastUserActivity: () => last });
  clock.auto = false;
  const run = createPrefetchCore(fake).start(["FZ0001"]);
  await yieldLoop();
  check("no consulta con userBusy", stats.searches.length, 0);
  busy = false; last = clock.t - 1000;
  await yieldLoop();
  check("no consulta con actividad reciente (<3 s)", stats.searches.length, 0);
  last = clock.t - 5000;
  await run;
  check("consulta tras la espera", stats.searches.length, 1);
}

// 6. pausa / reanudar
{
  const { fake, stats } = mkFake(mkCodes(100));
  let core;
  const inner = fake.search;
  fake.search = async (p) => { const r = await inner(p); if (stats.searches.length === 2) core.pause(); return r; };
  core = createPrefetchCore(fake);
  const run = core.start(["FZ0001"]);
  await yieldLoop(60);
  const frozen = stats.searches.length;
  await yieldLoop(60);
  check("pause detiene", [frozen, stats.searches.length], [2, 2]);
  core.resume();
  await run;
  check("resume continúa", stats.searches.length > 2 && stats.saved.length === 100, true);
}

finish();
